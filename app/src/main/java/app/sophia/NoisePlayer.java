package app.sophia;

import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioRouting;
import android.media.AudioTrack;
import android.os.Handler;

/**
 * Generates white, pink or brown noise forever and streams it to an AudioTrack.
 * Volume changes and start/stop are smoothed so there are never clicks or pops.
 */
final class NoisePlayer {
    static final int WHITE = 0, PINK = 1, BROWN = 2;

    private static final int SAMPLE_RATE = 44100;

    private final AudioAttributes attributes;
    private AudioTrack track;
    private Thread thread;

    private volatile boolean running;
    private volatile boolean stopping;
    private volatile int type = WHITE;
    private volatile float targetVolume = 0.6f;
    private volatile float fadeOutStep = 1f / (SAMPLE_RATE * 0.4f);

    NoisePlayer(AudioAttributes attributes) {
        this.attributes = attributes;
    }

    boolean isPlaying() {
        return running && !stopping;
    }

    void setType(int type) {
        this.type = type;
    }

    void setVolume(float volume) {
        this.targetVolume = volume;
    }

    AudioTrack track() {
        return track;
    }

    void start(AudioDeviceInfo speaker, AudioRouting.OnRoutingChangedListener routing, Handler handler) {
        if (running && !stopping) return;
        if (running) {
            // A fade-out is still finishing; wait for it so we never have two tracks.
            joinQuietly();
        }
        int minBuf = AudioTrack.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_OUT_MONO,
                AudioFormat.ENCODING_PCM_FLOAT);
        track = new AudioTrack.Builder()
                .setAudioAttributes(attributes)
                .setAudioFormat(new AudioFormat.Builder()
                        .setSampleRate(SAMPLE_RATE)
                        .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build())
                .setBufferSizeInBytes(Math.max(minBuf, SAMPLE_RATE * 4 / 4))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build();
        if (speaker != null) track.setPreferredDevice(speaker);
        if (routing != null) track.addOnRoutingChangedListener(routing, handler);
        track.play();

        running = true;
        stopping = false;
        final AudioTrack t = track;
        thread = new Thread(() -> loop(t), "SophIA-noise");
        thread.setPriority(Thread.MAX_PRIORITY);
        thread.start();
    }

    /** Fades out over the given number of seconds, then releases the track. */
    void stop(float fadeSeconds) {
        if (!running) return;
        fadeOutStep = 1f / (SAMPLE_RATE * Math.max(0.05f, fadeSeconds));
        stopping = true;
    }

    void stopNow() {
        stop(0.05f);
        joinQuietly();
    }

    private void joinQuietly() {
        Thread t = thread;
        if (t != null) {
            try {
                t.join(3000);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private void loop(AudioTrack t) {
        float[] buf = new float[1024];
        // Random generator state (xorshift: fast and good enough for noise).
        int seed = (int) System.nanoTime() | 1;
        // Pink noise filter state (Paul Kellet's method).
        float b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        // Brown noise state.
        float brown = 0;
        float gain = 0f;      // what we're playing at now
        float fade = 0f;      // 0..1 start/stop envelope
        final float fadeInStep = 1f / (SAMPLE_RATE * 1.5f);

        try {
            while (true) {
                boolean isStopping = stopping;
                float target = targetVolume;
                int kind = type;
                for (int i = 0; i < buf.length; i++) {
                    seed ^= seed << 13;
                    seed ^= seed >>> 17;
                    seed ^= seed << 5;
                    float w = (seed & 0xFFFFFF) / 8388608f - 1f; // -1..1

                    float s;
                    if (kind == PINK) {
                        b0 = 0.99886f * b0 + w * 0.0555179f;
                        b1 = 0.99332f * b1 + w * 0.0750759f;
                        b2 = 0.96900f * b2 + w * 0.1538520f;
                        b3 = 0.86650f * b3 + w * 0.3104856f;
                        b4 = 0.55000f * b4 + w * 0.5329522f;
                        b5 = -0.7616f * b5 - w * 0.0168980f;
                        s = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362f) * 0.11f;
                        b6 = w * 0.115926f;
                    } else if (kind == BROWN) {
                        brown = (brown + 0.02f * w) / 1.02f;
                        s = brown * 3.5f;
                    } else {
                        s = w * 0.35f;
                    }

                    if (isStopping) {
                        fade = Math.max(0f, fade - fadeOutStep);
                    } else if (fade < 1f) {
                        fade = Math.min(1f, fade + fadeInStep);
                    }
                    gain += (target - gain) * 0.0003f;
                    float out = s * gain * fade;
                    buf[i] = out > 1f ? 1f : (out < -1f ? -1f : out);
                }
                t.write(buf, 0, buf.length, AudioTrack.WRITE_BLOCKING);
                if (isStopping && fade <= 0f) break;
            }
        } finally {
            try {
                t.stop();
            } catch (IllegalStateException ignored) {
            }
            t.release();
            running = false;
            stopping = false;
        }
    }
}
