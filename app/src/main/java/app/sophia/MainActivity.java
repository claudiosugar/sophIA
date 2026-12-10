package app.sophia;

import android.Manifest;
import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.widget.Button;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity implements PlaybackService.Listener {

    private PlaybackService service;

    private TextView routeWarning, noiseState, songTitle, songState;
    private android.view.View noiseButton, songButton;
    private android.widget.ImageView noiseIcon, songIcon;
    private android.widget.Switch songLoop;
    private Button[] typeButtons, timerButtons;
    private static final int[] TIMER_MINUTES = {0, 30, 60, 120};
    private static final String[] TIMER_LABELS = {"Never", "30 min", "1 h", "2 h"};
    private SeekBar noiseVolume, songVolume;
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
        // Android 15+ draws apps under the status and navigation bars: keep SophIA clear of them.
        findViewById(R.id.root).setOnApplyWindowInsetsListener((v, insets) -> {
            int l, t, r, b;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = insets.getInsets(android.view.WindowInsets.Type.systemBars()
                        | android.view.WindowInsets.Type.displayCutout());
                l = i.left; t = i.top; r = i.right; b = i.bottom;
            } else {
                l = insets.getSystemWindowInsetLeft(); t = insets.getSystemWindowInsetTop();
                r = insets.getSystemWindowInsetRight(); b = insets.getSystemWindowInsetBottom();
            }
            v.setPadding(l, t, r, b);
            return insets;
        });

        routeWarning = findViewById(R.id.routeWarning);
        noiseState = findViewById(R.id.noiseState);
        noiseIcon = findViewById(R.id.noiseIcon);
        songTitle = findViewById(R.id.songTitle);
        songState = findViewById(R.id.songState);
        songIcon = findViewById(R.id.songIcon);

        // SophÍA, with the ÍA in violet italics, as in the logo.
        android.text.SpannableString mark = new android.text.SpannableString("SophÍA");
        mark.setSpan(new android.text.style.StyleSpan(android.graphics.Typeface.BOLD_ITALIC), 4, 6, 0);
        mark.setSpan(new android.text.style.ForegroundColorSpan(getColor(R.color.violet)), 4, 6, 0);
        ((TextView) findViewById(R.id.wordmark)).setText(mark);
        noiseButton = findViewById(R.id.noiseButton);
        songButton = findViewById(R.id.songButton);
        noiseVolume = findViewById(R.id.noiseVolume);
        songVolume = findViewById(R.id.songVolume);
        songLoop = findViewById(R.id.songLoop);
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
            if (!service.hasSong()) return;
            askForNotificationPermission();
            if (service.isSongPlaying()) service.stopSong();
            else service.playSong();
        });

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
            refresh();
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
        noiseVolume.setProgress(toProgress(service.getNoiseVolume()));
        songVolume.setProgress(toProgress(service.getSongVolume()));
        songLoop.setChecked(service.getSongLoop());
        // "Start white noise when the song ends" is no longer offered.
        service.setSongThenNoise(false);
    }

    @Override
    public void onPlaybackChanged() {
        runOnUiThread(this::refresh);
    }

    private void refresh() {
        if (service == null) return;

        boolean noiseOn = service.isNoisePlaying();
        setTile(noiseButton, noiseIcon, noiseOn, R.color.lavender);
        noiseState.setText(noiseOn ? "Playing" : "Tap to play");
        noiseButton.setContentDescription(noiseOn ? "Stop white noise" : "Play white noise");

        int type = service.getNoiseType();
        for (int i = 0; i < typeButtons.length; i++) typeButtons[i].setSelected(i == type);

        boolean songOn = service.isSongPlaying();
        String name = service.getSongName();
        songTitle.setText(name == null ? "Song" : name);
        setTile(songButton, songIcon, songOn, R.color.peach);
        songState.setText(!service.hasSong() ? "No song in this build"
                : songOn ? "Playing" : service.getSongLoop() ? "Tap to play · repeats" : "Tap to play");
        songButton.setContentDescription((songOn ? "Stop " : "Play ") + songTitle.getText());

        // Sleep timer: the chosen chip shows the time left.
        long left = service.timerRemaining();
        int choice = left > 0 ? service.getTimerChoice() : 0;
        for (int i = 0; i < timerButtons.length; i++) {
            boolean sel = TIMER_MINUTES[i] == choice;
            timerButtons[i].setSelected(sel);
            if (sel && left > 0) {
                long sec = left / 1000;
                timerButtons[i].setText(String.format("%d:%02d:%02d", sec / 3600, (sec / 60) % 60, sec % 60));
            } else {
                timerButtons[i].setText(TIMER_LABELS[i]);
            }
        }

        // Only speak up when the phone sends SophIA somewhere other than the speaker.
        routeWarning.setVisibility(service.route() == PlaybackService.Route.ELSEWHERE
                ? android.view.View.VISIBLE : android.view.View.GONE);

        String error = service.takeLastError();
        if (error != null) Toast.makeText(this, error, Toast.LENGTH_LONG).show();
    }

    // A playing tile shows a stop button on dark ink; an idle one, a play button on white.
    private void setTile(android.view.View tile, android.widget.ImageView icon, boolean on, int tileColor) {
        icon.setBackgroundResource(on ? R.drawable.circle_ink : R.drawable.circle_white);
        icon.setImageResource(on ? R.drawable.ic_stop : R.drawable.ic_play);
        icon.setImageTintList(android.content.res.ColorStateList.valueOf(getColor(on ? tileColor : R.color.ink)));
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
