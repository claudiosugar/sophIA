package app.sophia;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.view.View;
import android.view.Window;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

/**
 * Hosts the shared offline SophIA web app inside a full-bleed WebView and bridges
 * audio playback to PlaybackService (speaker-while-headphones), local nap reminders,
 * system sharing, and GitHub one-tap APK updates.
 */
public class MainActivity extends Activity implements PlaybackService.Listener {

    private static final int REQ_FILE_CHOOSER = 101;

    private WebView webView;
    private volatile PlaybackService service;
    private volatile String updateUrl;
    private ValueCallback<Uri[]> filePathCallback;
    private boolean pageLoaded;
    private int insetTopDp;
    private int insetBottomDp;

    private final ServiceConnection connection = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder binder) {
            service = ((PlaybackService.LocalBinder) binder).service();
            service.setListener(MainActivity.this);
            service.setSongThenNoise(false);
            pushAudioState();
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            service = null;
        }
    };

    @SuppressLint("SetJavaScriptEnabled")
    @SuppressWarnings("deprecation")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);

        webView = findViewById(R.id.webView);
        webView.setBackgroundColor(getColor(R.color.bg));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setAllowFileAccess(true);
        ws.setAllowFileAccessFromFileURLs(true);
        ws.setMediaPlaybackRequiresUserGesture(false);

        webView.addJavascriptInterface(new NativeBridge(), "SophiaNative");
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                pageLoaded = true;
                pushInsets();
                pushAudioState();
                if (updateUrl != null) {
                    evalJs("window.SophiaApp && window.SophiaApp.onUpdateAvailable()");
                }
            }
        });

        // Forward system bar & cutout insets to CSS safe-area variables.
        findViewById(R.id.root).setOnApplyWindowInsetsListener((v, insets) -> {
            int topPx, bottomPx;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = insets.getInsets(
                        android.view.WindowInsets.Type.systemBars()
                                | android.view.WindowInsets.Type.displayCutout());
                topPx = i.top;
                bottomPx = i.bottom;
            } else {
                topPx = insets.getSystemWindowInsetTop();
                bottomPx = insets.getSystemWindowInsetBottom();
            }
            float density = getResources().getDisplayMetrics().density;
            insetTopDp = Math.round(topPx / density);
            insetBottomDp = Math.round(bottomPx / density);
            pushInsets();
            return insets;
        });

        webView.loadUrl("file:///android_asset/index.html");
    }

    @Override
    protected void onStart() {
        super.onStart();
        bindService(new Intent(this, PlaybackService.class), connection, Context.BIND_AUTO_CREATE);
        Updater.check(this, (build, url) -> {
            updateUrl = url;
            if (pageLoaded) {
                evalJs("window.SophiaApp && window.SophiaApp.onUpdateAvailable()");
            }
        });
    }

    @Override
    protected void onStop() {
        if (service != null) service.setListener(null);
        unbindService(connection);
        service = null;
        super.onStop();
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER && filePathCallback != null) {
            Uri[] result = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            filePathCallback.onReceiveValue(result);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null && pageLoaded) {
            webView.evaluateJavascript(
                    "window.SophiaApp ? window.SophiaApp.handleBack() : false",
                    value -> {
                        if (!"true".equals(value)) {
                            finish();
                        }
                    });
        } else {
            super.onBackPressed();
        }
    }

    @Override
    public void onPlaybackChanged() {
        runOnUiThread(() -> {
            PlaybackService s = service;
            if (s != null) {
                String err = s.takeLastError();
                if (err != null) Toast.makeText(this, err, Toast.LENGTH_LONG).show();
            }
            pushAudioState();
        });
    }

    private void pushInsets() {
        if (!pageLoaded) return;
        evalJs("window.SophiaApp && window.SophiaApp.setInsets(" + insetTopDp + "," + insetBottomDp + ")");
    }

    private void pushAudioState() {
        if (!pageLoaded) return;
        String json = buildAudioStateJson();
        evalJs("window.SophiaAudio && window.SophiaAudio.onNativeState(" + JSONObject.quote(json) + ")");
    }

    private void evalJs(String script) {
        if (webView != null) {
            webView.evaluateJavascript(script, null);
        }
    }

    private String buildAudioStateJson() {
        JSONObject o = new JSONObject();
        PlaybackService s = service;
        try {
            if (s == null) {
                o.put("noisePlaying", false);
                o.put("songPlaying", false);
                o.put("noiseType", NoisePlayer.PINK);
                o.put("noiseVolume", 0.6);
                o.put("songVolume", 0.7);
                o.put("songLoop", true);
                o.put("songName", "Canción");
                o.put("hasSong", true);
                o.put("timerChoice", 0);
                o.put("timerRemainingMs", 0);
                o.put("routeWarning", false);
            } else {
                o.put("noisePlaying", s.isNoisePlaying());
                o.put("songPlaying", s.isSongPlaying());
                o.put("noiseType", s.getNoiseType());
                o.put("noiseVolume", s.getNoiseVolume());
                o.put("songVolume", s.getSongVolume());
                o.put("songLoop", s.getSongLoop());
                String name = s.getSongName();
                o.put("songName", name == null ? "Canción" : name);
                o.put("hasSong", s.hasSong());
                o.put("timerChoice", s.getTimerChoice());
                o.put("timerRemainingMs", s.timerRemaining());
                o.put("routeWarning", s.route() == PlaybackService.Route.ELSEWHERE);
            }
        } catch (Exception ignored) {
        }
        return o.toString();
    }

    private void askForNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 2);
        }
    }

    @SuppressWarnings("deprecation")
    private void applySystemBarColors(boolean night) {
        int bg = night ? Color.parseColor("#131122") : getColor(R.color.bg);
        Window w = getWindow();
        w.setStatusBarColor(bg);
        w.setNavigationBarColor(bg);
        if (webView != null) webView.setBackgroundColor(bg);
        findViewById(R.id.root).setBackgroundColor(bg);

        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = w.getInsetsController();
            if (c != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                c.setSystemBarsAppearance(night ? 0 : mask, mask);
            }
        } else {
            int flags = w.getDecorView().getSystemUiVisibility();
            int lightFlags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            w.getDecorView().setSystemUiVisibility(night ? (flags & ~lightFlags) : (flags | lightFlags));
        }
    }

    private PendingIntent reminderPendingIntent(String title, String body) {
        Intent i = new Intent(this, ReminderReceiver.class);
        if (title != null) i.putExtra(ReminderReceiver.EXTRA_TITLE, title);
        if (body != null) i.putExtra(ReminderReceiver.EXTRA_BODY, body);
        return PendingIntent.getBroadcast(
                this,
                42,
                i,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private final class NativeBridge {

        @JavascriptInterface
        public String getAudioState() {
            return buildAudioStateJson();
        }

        @JavascriptInterface
        public void playNoise() {
            runOnUiThread(() -> {
                askForNotificationPermission();
                if (service != null) service.playNoise();
            });
        }

        @JavascriptInterface
        public void stopNoise() {
            runOnUiThread(() -> {
                if (service != null) service.stopNoise();
            });
        }

        @JavascriptInterface
        public void setNoiseType(int type) {
            runOnUiThread(() -> {
                if (service != null) service.setNoiseType(type);
            });
        }

        @JavascriptInterface
        public void setNoiseVolume(float v) {
            runOnUiThread(() -> {
                if (service != null) service.setNoiseVolume(Math.max(0f, Math.min(1f, v)));
            });
        }

        @JavascriptInterface
        public void playSong() {
            runOnUiThread(() -> {
                askForNotificationPermission();
                if (service != null && service.hasSong()) service.playSong();
            });
        }

        @JavascriptInterface
        public void stopSong() {
            runOnUiThread(() -> {
                if (service != null) service.stopSong();
            });
        }

        @JavascriptInterface
        public void setSongLoop(boolean loop) {
            runOnUiThread(() -> {
                if (service != null) {
                    service.setSongLoop(loop);
                    pushAudioState();
                }
            });
        }

        @JavascriptInterface
        public void setSongVolume(float v) {
            runOnUiThread(() -> {
                if (service != null) service.setSongVolume(Math.max(0f, Math.min(1f, v)));
            });
        }

        @JavascriptInterface
        public void setTimer(int minutes) {
            runOnUiThread(() -> {
                if (service != null) service.setTimer(minutes);
            });
        }

        @JavascriptInterface
        public void stopAll() {
            runOnUiThread(() -> {
                if (service != null) service.stopAll(1.5f);
            });
        }

        @JavascriptInterface
        public void setNightMode(boolean night) {
            runOnUiThread(() -> applySystemBarColors(night));
        }

        @JavascriptInterface
        public void scheduleReminder(long epochMs, String title, String body) {
            runOnUiThread(() -> {
                askForNotificationPermission();
                AlarmManager am = getSystemService(AlarmManager.class);
                if (am == null || epochMs <= System.currentTimeMillis()) return;
                PendingIntent pi = reminderPendingIntent(title, body);
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, epochMs, pi);
            });
        }

        @JavascriptInterface
        public void cancelReminder() {
            runOnUiThread(() -> {
                AlarmManager am = getSystemService(AlarmManager.class);
                if (am == null) return;
                am.cancel(reminderPendingIntent(null, null));
            });
        }

        @JavascriptInterface
        public void shareText(String title, String text) {
            runOnUiThread(() -> {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_SUBJECT, title);
                send.putExtra(Intent.EXTRA_TEXT, text);
                startActivity(Intent.createChooser(send, title));
            });
        }

        @JavascriptInterface
        public boolean hasUpdate() {
            return updateUrl != null;
        }

        @JavascriptInterface
        public boolean installUpdate() {
            final String url = updateUrl;
            if (url == null) return false;
            runOnUiThread(() -> {
                boolean started = Updater.install(MainActivity.this, url, () ->
                        evalJs("window.SophiaApp && window.SophiaApp.onUpdateFailed()"));
                if (!started) {
                    evalJs("window.SophiaApp && window.SophiaApp.onUpdateAvailable()");
                }
            });
            return true;
        }
    }
}
