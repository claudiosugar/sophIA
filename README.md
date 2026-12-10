# SophIA

White noise and a lullaby for baby, made for one family.

- **Android:** plays from the phone's own speaker while your music keeps playing in your headphones.
- **iPhone:** a web app you add to your home screen. It plays through whatever is connected,
  because iPhone doesn't let two apps use different outputs at once.

## Install on Android

1. On your phone, open this repository's **Releases** page and tap **SophIA.apk**.
2. When Android asks, allow your browser to install apps ("Install unknown apps").
3. Open SophIA and tap **Play song**. The song is built in, so there's nothing to choose.

Every change pushed to `main` builds a new APK. Installing it updates the app and keeps your settings.

## Use on iPhone

1. Open the GitHub Pages address of this repository in Safari.
2. Tap Share → **Add to Home Screen**.
3. Open SophIA from the home screen and tap **Play song**.

## Notes

- The song lives in the `song/` folder and is built into both apps. To change it, replace the file there.
- Speaker-while-headphones works best with Bluetooth headphones. Some phones refuse to
  split the sound while *wired* headphones are plugged in; SophIA shows a warning when that happens.
- The phone speaker has its own volume. Set it with the volume buttons before you connect headphones.
