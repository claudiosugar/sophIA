package app.sophia;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.AssetFileDescriptor;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.AudioRouting;
import android.media.AudioTrack;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Binder;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

/**
 * Plays the white noise and the song in the background.
 *
 * Two things make "speaker for baby, headphones for you" work:
 *  1. Every sound is pinned to the phone's built-in speaker with setPreferredDevice().
 *  2. SophIA never asks Android for audio focus, so your music app is never told to pause.
 */
public class PlaybackService extends Service {

    public interface Listener {
        void onPlaybackChanged();
    }

    public final class LocalBinder extends Binder {
        PlaybackService service() {
            return PlaybackService.this;
        }
    }

    enum Route { NOTHING_PLAYING, SPEAKER, ELSEWHERE }

    private static final String ACTION_STOP = "app.sophia.STOP";
    private static final String CHANNEL_ID = "playback";
    private static final int NOTIFICATION_ID = 1;
    private static final float TIMER_FADE_SECONDS = 10f;

    private final IBinder binder = new LocalBinder();
    private final Handler main = new Handler(Looper.getMainLooper());

    private AudioManager audioManager;
    private AudioAttributes attributes;
    private SharedPreferences prefs;
    private PowerManager.WakeLock wakeLock;

    private NoisePlayer noise;
    private MediaPlayer song;
    private boolean songPlaying;
    private boolean foreground;
    private long timerEndsAt; // 0 = no timer
    private String lastError;
    private String bundledSong; // file name of the song built into the app, if any
    private Listener listener;

    private final AudioRouting.OnRoutingChangedListener routingListener = r -> notifyChanged();

    private final AudioDeviceCallback deviceCallback = new AudioDeviceCallback() {
        @Override
        public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
            pinToSpeaker();
        }

        @Override
        public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
            pinToSpeaker();
        }
    };

    private final Runnable timerTick = new Runnable() {
        @Override
        public void run() {
            if (timerEndsAt == 0) return;
            if (System.currentTimeMillis() >= timerEndsAt) {
                timerEndsAt = 0;
                stopAll(TIMER_FADE_SECONDS);
            } else {
                main.postDelayed(this, 1000);
            }
            notifyChanged();
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        audioManager = getSystemService(AudioManager.class);
        prefs = getSharedPreferences("sophia", MODE_PRIVATE);
        attributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
        bundledSong = findBundledSong();
        noise = new NoisePlayer(attributes);
        noise.setType(getNoiseType());
        noise.setVolume(getNoiseVolume());
        wakeLock = getSystemService(PowerManager.class)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SophIA:playback");
        wakeLock.setReferenceCounted(false);
        audioManager.registerAudioDeviceCallback(deviceCallback, main);

        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Sonidos en reproducción",
                NotificationManager.IMPORTANCE_LOW);
        channel.setShowBadge(false);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return binder;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopAll(1.5f);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        audioManager.unregisterAudioDeviceCallback(deviceCallback);
        main.removeCallbacksAndMessages(null);
        noise.stopNow();
        releaseSong();
        if (wakeLock.isHeld()) wakeLock.release();
        super.onDestroy();
    }

    void setListener(Listener listener) {
        this.listener = listener;
    }

    // ---------- White noise ----------

    boolean isNoisePlaying() {
        return noise.isPlaying();
    }

    void playNoise() {
        ensureForeground();
        noise.start(speaker(), routingListener, main);
        updateNotification();
        notifyChanged();
    }

    void stopNoise() {
        noise.stop(1.0f);
        afterSomethingStopped(1.5f);
        notifyChanged();
    }

    int getNoiseType() {
        return prefs.getInt("noiseType", NoisePlayer.PINK);
    }

    void setNoiseType(int type) {
        prefs.edit().putInt("noiseType", type).apply();
        noise.setType(type);
        notifyChanged();
    }

    float getNoiseVolume() {
        return prefs.getFloat("noiseVolume", 0.6f);
    }

    void setNoiseVolume(float v) {
        prefs.edit().putFloat("noiseVolume", v).apply();
        noise.setVolume(v);
    }

    // ---------- Song ----------

    boolean isSongPlaying() {
        return songPlaying;
    }

    boolean hasSong() {
        return bundledSong != null || getSongUri() != null;
    }

    boolean hasBundledSong() {
        return bundledSong != null;
    }

    String getSongName() {
        if (bundledSong != null) {
            int dot = bundledSong.lastIndexOf('.');
            return dot > 0 ? bundledSong.substring(0, dot) : bundledSong;
        }
        return prefs.getString("songName", null);
    }

    private String findBundledSong() {
        try {
            String[] files = getAssets().list("");
            if (files != null) {
                for (String f : files) {
                    if (f.toLowerCase().matches(".+\\.(mp3|m4a|aac|ogg|wav|flac)")) return f;
                }
            }
        } catch (java.io.IOException ignored) {
        }
        return null;
    }

    Uri getSongUri() {
        String s = prefs.getString("songUri", null);
        return s == null ? null : Uri.parse(s);
    }

    void setSong(Uri uri, String name) {
        boolean wasPlaying = songPlaying;
        stopSong();
        prefs.edit().putString("songUri", uri.toString()).putString("songName", name).apply();
        if (wasPlaying) playSong();
        notifyChanged();
    }

    boolean getSongLoop() {
        return prefs.getBoolean("songLoop", true);
    }

    void setSongLoop(boolean loop) {
        prefs.edit().putBoolean("songLoop", loop).apply();
        if (song != null) song.setLooping(loop);
    }

    boolean getSongThenNoise() {
        return prefs.getBoolean("songThenNoise", false);
    }

    void setSongThenNoise(boolean on) {
        prefs.edit().putBoolean("songThenNoise", on).apply();
    }

    float getSongVolume() {
        return prefs.getFloat("songVolume", 0.7f);
    }

    void setSongVolume(float v) {
        prefs.edit().putFloat("songVolume", v).apply();
        if (song != null) song.setVolume(v, v);
    }

    void playSong() {
        Uri uri = getSongUri();
        if (bundledSong == null && uri == null) return;
        releaseSong();
        lastError = null;

        MediaPlayer mp = new MediaPlayer();
        mp.setAudioAttributes(attributes);
        try {
            if (bundledSong != null) {
                try (AssetFileDescriptor afd = getAssets().openFd(bundledSong)) {
                    mp.setDataSource(afd);
                }
            } else {
                mp.setDataSource(this, uri);
            }
        } catch (Exception e) {
            mp.release();
            lastError = "No se pudo abrir la canción.";
            notifyChanged();
            return;
        }
        mp.setLooping(getSongLoop());
        float v = getSongVolume();
        mp.setVolume(v, v);
        AudioDeviceInfo sp = speaker();
        if (sp != null) mp.setPreferredDevice(sp);
        mp.addOnRoutingChangedListener(routingListener, main);
        mp.setOnPreparedListener(p -> {
            if (song == p) {
                p.start();
                notifyChanged();
            }
        });
        mp.setOnCompletionListener(p -> {
            if (song != p) return;
            releaseSong();
            if (getSongThenNoise()) {
                playNoise();
            } else {
                afterSomethingStopped(0);
            }
            notifyChanged();
        });
        mp.setOnErrorListener((p, what, extra) -> {
            if (song == p) {
                releaseSong();
                lastError = "No se pudo reproducir la canción.";
                afterSomethingStopped(0);
                notifyChanged();
            }
            return true;
        });

        song = mp;
        songPlaying = true;
        ensureForeground();
        updateNotification();
        mp.prepareAsync();
        notifyChanged();
    }

    void stopSong() {
        fadeOutSong(0.8f);
        afterSomethingStopped(1.0f);
        notifyChanged();
    }

    private void fadeOutSong(float seconds) {
        final MediaPlayer mp = song;
        if (mp == null) return;
        songPlaying = false;
        song = null;
        final float start = getSongVolume();
        final int steps = Math.max(1, (int) (seconds * 20));
        for (int i = 1; i <= steps; i++) {
            final int step = i;
            main.postDelayed(() -> {
                try {
                    if (step == steps) {
                        mp.stop();
                        mp.release();
                    } else {
                        float v = start * (1f - (float) step / steps);
                        mp.setVolume(v, v);
                    }
                } catch (IllegalStateException ignored) {
                    mp.release();
                }
            }, step * 50L);
        }
    }

    private void releaseSong() {
        songPlaying = false;
        if (song != null) {
            try {
                song.release();
            } catch (Exception ignored) {
            }
            song = null;
        }
    }

    String takeLastError() {
        String e = lastError;
        lastError = null;
        return e;
    }

    // ---------- Timer & stop ----------

    void setTimer(int minutes) {
        main.removeCallbacks(timerTick);
        if (minutes <= 0) {
            timerEndsAt = 0;
        } else {
            timerEndsAt = System.currentTimeMillis() + minutes * 60_000L;
            main.postDelayed(timerTick, 1000);
        }
        prefs.edit().putInt("timerMinutes", Math.max(0, minutes)).apply();
        notifyChanged();
    }

    int getTimerChoice() {
        return prefs.getInt("timerMinutes", 0);
    }

    /** Milliseconds left on the sleep timer, or 0 if there's no timer running. */
    long timerRemaining() {
        return timerEndsAt == 0 ? 0 : Math.max(0, timerEndsAt - System.currentTimeMillis());
    }

    void stopAll(float fadeSeconds) {
        noise.stop(fadeSeconds);
        fadeOutSong(fadeSeconds);
        if (timerEndsAt != 0) {
            timerEndsAt = 0;
            main.removeCallbacks(timerTick);
        }
        afterSomethingStopped(fadeSeconds + 0.5f);
        notifyChanged();
    }

    private void afterSomethingStopped(float delaySeconds) {
        updateNotification();
        main.postDelayed(() -> {
            if (!noise.isPlaying() && !songPlaying && foreground) {
                foreground = false;
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
                if (wakeLock.isHeld()) wakeLock.release();
            }
        }, (long) (delaySeconds * 1000) + 100);
    }

    // ---------- Routing to the speaker ----------

    private AudioDeviceInfo speaker() {
        for (AudioDeviceInfo d : audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            if (d.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) return d;
        }
        return null;
    }

    /** Re-applies the speaker choice, e.g. after headphones are plugged in or connect. */
    private void pinToSpeaker() {
        AudioDeviceInfo sp = speaker();
        AudioTrack t = noise.track();
        try {
            if (t != null && noise.isPlaying()) t.setPreferredDevice(sp);
        } catch (IllegalStateException ignored) {
        }
        if (song != null) song.setPreferredDevice(sp);
        notifyChanged();
    }

    Route route() {
        AudioDeviceInfo d = null;
        try {
            AudioTrack t = noise.track();
            if (noise.isPlaying() && t != null) d = t.getRoutedDevice();
            if (d == null && songPlaying && song != null) d = song.getRoutedDevice();
        } catch (IllegalStateException ignored) {
        }
        if (!noise.isPlaying() && !songPlaying) return Route.NOTHING_PLAYING;
        if (d == null) return Route.SPEAKER; // still starting up
        return d.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER ? Route.SPEAKER : Route.ELSEWHERE;
    }

    boolean headphonesConnected() {
        for (AudioDeviceInfo d : audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            switch (d.getType()) {
                case AudioDeviceInfo.TYPE_WIRED_HEADSET:
                case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
                case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
                case AudioDeviceInfo.TYPE_USB_HEADSET:
                case AudioDeviceInfo.TYPE_BLE_HEADSET:
                    return true;
                default:
                    break;
            }
        }
        return false;
    }

    // ---------- Foreground notification ----------

    private void ensureForeground() {
        if (!foreground) {
            startForegroundService(new Intent(this, PlaybackService.class));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, buildNotification(),
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, buildNotification());
            }
            foreground = true;
        }
        if (!wakeLock.isHeld()) wakeLock.acquire();
    }

    private void updateNotification() {
        if (foreground) {
            getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, buildNotification());
        }
    }

    private String noiseLabel() {
        switch (getNoiseType()) {
            case NoisePlayer.PINK: return "Ruido rosa";
            case NoisePlayer.BROWN: return "Ruido marrón";
            case NoisePlayer.RAIN: return "Lluvia";
            case NoisePlayer.WOMB: return "Sonido de útero";
            default: return "Ruido blanco";
        }
    }

    private Notification buildNotification() {
        String text;
        if (noise.isPlaying() && songPlaying) text = noiseLabel() + " y canción";
        else if (songPlaying) text = "Canción";
        else if (noise.isPlaying()) text = noiseLabel();
        else text = "Parando…";

        PendingIntent open = PendingIntent.getActivity(this, 0,
                new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, 1,
                new Intent(this, PlaybackService.class).setAction(ACTION_STOP),
                PendingIntent.FLAG_IMMUTABLE);

        return new Notification.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("SophÍA está sonando")
                .setContentText(text + " · altavoz del teléfono")
                .setContentIntent(open)
                .setOngoing(true)
                .setShowWhen(false)
                .setCategory(Notification.CATEGORY_SERVICE)
                .addAction(new Notification.Action.Builder(
                        Icon.createWithResource(this, R.drawable.ic_notify), "Parar", stop).build())
                .build();
    }

    private void notifyChanged() {
        if (listener != null) listener.onPlaybackChanged();
    }
}
