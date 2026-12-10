package app.sophia;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.provider.Settings;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Checks GitHub for a newer SophIA build and installs it with one tap.
 * Android always asks the person to confirm an install; this just makes it a single tap.
 */
final class Updater {
    private static final String RELEASE =
            "https://api.github.com/repos/claudiosugar/sophIA/releases/tags/latest";

    interface Callback {
        void onUpdateAvailable(int build, String apkUrl);
    }

    private Updater() {
    }

    static void check(Activity activity, Callback callback) {
        new Thread(() -> {
            try {
                JSONObject release = new JSONObject(get(RELEASE));
                Matcher m = Pattern.compile("build (\\d+)").matcher(release.optString("name"));
                if (!m.find()) return;
                int build = Integer.parseInt(m.group(1));
                long current = activity.getPackageManager()
                        .getPackageInfo(activity.getPackageName(), 0).getLongVersionCode();
                if (build <= current) return;
                JSONArray assets = release.getJSONArray("assets");
                for (int i = 0; i < assets.length(); i++) {
                    JSONObject a = assets.getJSONObject(i);
                    if (a.optString("name").endsWith(".apk")) {
                        String url = a.getString("browser_download_url");
                        activity.runOnUiThread(() -> callback.onUpdateAvailable(build, url));
                        return;
                    }
                }
            } catch (Exception ignored) {
                // No internet or GitHub unreachable: just try again next time.
            }
        }, "SophIA-update-check").start();
    }

    /** Returns false if the person first needs to allow SophIA to install updates. */
    static boolean install(Activity activity, String apkUrl, Runnable onFailure) {
        if (!activity.getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(activity, "Permite que SophÍA instale actualizaciones y vuelve a tocar Actualizar.",
                    Toast.LENGTH_LONG).show();
            activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + activity.getPackageName())));
            return false;
        }
        new Thread(() -> {
            try {
                PackageInstaller installer = activity.getPackageManager().getPackageInstaller();
                int id = installer.createSession(new PackageInstaller.SessionParams(
                        PackageInstaller.SessionParams.MODE_FULL_INSTALL));
                try (PackageInstaller.Session session = installer.openSession(id)) {
                    HttpURLConnection c = open(apkUrl);
                    try (InputStream in = c.getInputStream();
                         OutputStream out = session.openWrite("SophIA.apk", 0, -1)) {
                        byte[] buf = new byte[64 * 1024];
                        int n;
                        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                        session.fsync(out);
                    }
                    PendingIntent done = PendingIntent.getBroadcast(activity, 0,
                            new Intent(activity, UpdateReceiver.class),
                            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
                    session.commit(done.getIntentSender());
                }
            } catch (Exception e) {
                activity.runOnUiThread(onFailure);
            }
        }, "SophIA-update").start();
        return true;
    }

    private static HttpURLConnection open(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("Accept", "application/vnd.github+json, */*");
        return c;
    }

    private static String get(String url) throws Exception {
        HttpURLConnection c = open(url);
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        }
    }
}
