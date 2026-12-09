package app.sophia;

import android.Manifest;
import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.provider.OpenableColumns;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity implements PlaybackService.Listener {

    private static final int PICK_SONG = 1;

    private PlaybackService service;

    private TextView routeStatus, routeHint, songName, timerStatus;
    private Button noiseButton, songButton;
    private Button[] typeButtons, timerButtons;
    private static final int[] TIMER_MINUTES = {0, 30, 60, 120};
    private SeekBar noiseVolume, songVolume;
    private CheckBox songLoop, songThenNoise;
    private String updateUrl;

    private final ServiceConnection connection = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder binder) {
            service = ((PlaybackService.LocalBinder) binder).service();
            service.setListener(MainActivity.this);
            loadSettingsIntoUi();
            refresh();
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            service = null;
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        // The volume buttons control media volume while SophIA is open.
        setVolumeControlStream(AudioManager.STREAM_MUSIC);

        routeStatus = findViewById(R.id.routeStatus);
        routeHint = findViewById(R.id.routeHint);
        songName = findViewById(R.id.songName);
        timerStatus = findViewById(R.id.timerStatus);
        noiseButton = findViewById(R.id.noiseButton);
        songButton = findViewById(R.id.songButton);
        noiseVolume = findViewById(R.id.noiseVolume);
        songVolume = findViewById(R.id.songVolume);
        songLoop = findViewById(R.id.songLoop);
        songThenNoise = findViewById(R.id.songThenNoise);
        typeButtons = new Button[]{
                findViewById(R.id.typeWhite), findViewById(R.id.typePink), findViewById(R.id.typeBrown)};
        timerButtons = new Button[]{
                findViewById(R.id.timerOff), findViewById(R.id.timer30),
                findViewById(R.id.timer60), findViewById(R.id.timer120)};

        noiseButton.setOnClickListener(v -> {
            if (service == null) return;
            askForNotificationPermission();
            if (service.isNoisePlaying()) service.stopNoise();
            else service.playNoise();
        });

        songButton.setOnClickListener(v -> {
            if (service == null) return;
            if (!service.hasSong()) {
                pickSong();
                return;
            }
            askForNotificationPermission();
            if (service.isSongPlaying()) service.stopSong();
            else service.playSong();
        });

        findViewById(R.id.chooseSong).setOnClickListener(v -> pickSong());

        for (int i = 0; i < typeButtons.length; i++) {
            final int type = i;
            typeButtons[i].setOnClickListener(v -> {
                if (service != null) service.setNoiseType(type);
            });
        }

        for (int i = 0; i < timerButtons.length; i++) {
            final int minutes = TIMER_MINUTES[i];
            timerButtons[i].setOnClickListener(v -> {
                if (service != null) service.setTimer(minutes);
            });
        }

        noiseVolume.setOnSeekBarChangeListener(new SliderListener() {
            @Override
            public void onProgressChanged(SeekBar s, int progress, boolean fromUser) {
                if (fromUser && service != null) service.setNoiseVolume(toVolume(progress));
            }
        });
        songVolume.setOnSeekBarChangeListener(new SliderListener() {
            @Override
            public void onProgressChanged(SeekBar s, int progress, boolean fromUser) {
                if (fromUser && service != null) service.setSongVolume(toVolume(progress));
            }
        });

        songLoop.setOnCheckedChangeListener((b, checked) -> {
            if (service != null) service.setSongLoop(checked);
            songThenNoise.setEnabled(!checked);
        });
        songThenNoise.setOnCheckedChangeListener((b, checked) -> {
            if (service != null) service.setSongThenNoise(checked);
        });

        Button update = findViewById(R.id.updateButton);
        update.setOnClickListener(v -> {
            if (updateUrl == null) return;
            if (Updater.install(this, updateUrl, () -> {
                update.setEnabled(true);
                update.setText("⬆  Update failed · tap to try again");
            })) {
                update.setEnabled(false);
                update.setText("Downloading update…");
            }
        });

        findViewById(R.id.stopAll).setOnClickListener(v -> {
            if (service != null) service.stopAll(1.5f);
        });
    }

    @Override
    protected void onStart() {
        super.onStart();
        bindService(new Intent(this, PlaybackService.class), connection, Context.BIND_AUTO_CREATE);
        Updater.check(this, (build, url) -> {
            updateUrl = url;
            Button update = findViewById(R.id.updateButton);
            update.setEnabled(true);
            update.setText("⬆  New version · tap to update");
            update.setVisibility(android.view.View.VISIBLE);
        });
    }

    @Override
    protected void onStop() {
        if (service != null) service.setListener(null);
        unbindService(connection);
        service = null;
        super.onStop();
    }

    // Sliders feel more natural on a curved scale: small moves near the bottom stay quiet.
    private static float toVolume(int progress) {
        float p = progress / 100f;
        return p * p;
    }

    private static int toProgress(float volume) {
        return Math.round((float) Math.sqrt(volume) * 100f);
    }

    private void loadSettingsIntoUi() {
        // With a built-in song there's nothing to choose.
        findViewById(R.id.chooseSong).setVisibility(service.hasBundledSong() ? android.view.View.GONE : android.view.View.VISIBLE);
        noiseVolume.setProgress(toProgress(service.getNoiseVolume()));
        songVolume.setProgress(toProgress(service.getSongVolume()));
        songLoop.setChecked(service.getSongLoop());
        songThenNoise.setChecked(service.getSongThenNoise());
        songThenNoise.setEnabled(!service.getSongLoop());
    }

    @Override
    public void onPlaybackChanged() {
        runOnUiThread(this::refresh);
    }

    private void refresh() {
        if (service == null) return;

        boolean noiseOn = service.isNoisePlaying();
        noiseButton.setText(noiseOn ? "■  Stop white noise" : "▶  Play white noise");
        noiseButton.setActivated(noiseOn);

        int type = service.getNoiseType();
        for (int i = 0; i < typeButtons.length; i++) typeButtons[i].setSelected(i == type);

        boolean songOn = service.isSongPlaying();
        String name = service.getSongName();
        songName.setText(name == null ? "No song chosen yet" : "♪  " + name);
        songButton.setText(!service.hasSong() ? "Choose a song to play"
                : songOn ? "■  Stop song" : "▶  Play song");
        songButton.setActivated(songOn);

        // Sleep timer
        long left = service.timerRemaining();
        int choice = left > 0 ? service.getTimerChoice() : 0;
        for (int i = 0; i < timerButtons.length; i++) timerButtons[i].setSelected(TIMER_MINUTES[i] == choice);
        if (left > 0) {
            long totalSec = left / 1000;
            timerStatus.setText(String.format("Fades out and stops in %d:%02d:%02d",
                    totalSec / 3600, (totalSec / 60) % 60, totalSec % 60));
        } else {
            timerStatus.setText("Plays until you stop it");
        }

        // Where is the sound going?
        boolean headphones = service.headphonesConnected();
        switch (service.route()) {
            case NOTHING_PLAYING:
                routeStatus.setText(headphones
                        ? "🎧  Headphones connected · ready"
                        : "Nothing playing");
                routeStatus.setTextColor(getColor(R.color.text));
                routeHint.setText("SophIA always plays from the phone's own speaker, so your headphones stay free for your music.");
                break;
            case SPEAKER:
                routeStatus.setText("🔊  Playing from the phone speaker");
                routeStatus.setTextColor(getColor(R.color.good));
                routeHint.setText(headphones
                        ? "Your headphones are free for your own music."
                        : "Connect your headphones any time; SophIA stays on the speaker.");
                break;
            case ELSEWHERE:
                routeStatus.setText("⚠  Your phone sent SophIA to the headphones");
                routeStatus.setTextColor(getColor(R.color.warn));
                routeHint.setText("Some phones won't split sound while wired headphones are plugged in. "
                        + "Bluetooth headphones usually work.");
                break;
        }

        String error = service.takeLastError();
        if (error != null) Toast.makeText(this, error, Toast.LENGTH_LONG).show();
    }

    // ---------- Choosing the song file ----------

    private void pickSong() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("audio/*");
        startActivityForResult(intent, PICK_SONG);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PICK_SONG || resultCode != RESULT_OK || data == null || data.getData() == null) return;
        Uri uri = data.getData();
        try {
            // Keep access to the file after the phone restarts.
            getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (SecurityException ignored) {
        }
        String name = displayName(uri);
        if (service != null) service.setSong(uri, name);
    }

    private String displayName(Uri uri) {
        try (Cursor c = getContentResolver().query(uri,
                new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String n = c.getString(0);
                int dot = n.lastIndexOf('.');
                return dot > 0 ? n.substring(0, dot) : n;
            }
        } catch (Exception ignored) {
        }
        return "Your song";
    }

    private void askForNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 2);
        }
    }

    private abstract static class SliderListener implements SeekBar.OnSeekBarChangeListener {
        @Override
        public void onStartTrackingTouch(SeekBar s) {
        }

        @Override
        public void onStopTrackingTouch(SeekBar s) {
        }
    }
}
