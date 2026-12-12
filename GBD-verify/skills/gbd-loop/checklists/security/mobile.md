# Security detail: mobile apps (OWASP MASVS)

Assume an attacker can unpack the app, read every string and change its traffic. The server enforces everything.

- **No secrets in the binary:** every key in the app is public. Check source, `Info.plist`, `google-services.json`, `strings.xml`, env files bundled by Expo or React Native, Flutter `--dart-define`. Third-party keys restricted by app id; secret APIs called through your server. An unrestricted secret in the app: BLOCKER.
- **Storage:** tokens and secrets only in the Keychain (iOS) or Keystore with EncryptedSharedPreferences (Android), or `expo-secure-store` / `flutter_secure_storage`. Never in AsyncStorage, SharedPreferences, UserDefaults, plain SQLite or logs.
- **Network:** HTTPS only (no `NSAllowsArbitraryLoads`, no `usesCleartextTraffic="true"`); no TrustManager or `onReceivedSslError` that accepts every certificate. Certificate pinning only with a backup pin and a rotation plan.
- **Deep links:** every parameter validated; no payment, login or account change from a link without confirmation; verified App Links and associated domains.
- **WebViews:** JavaScript and file access off unless needed; no `addJavascriptInterface` exposed to untrusted content; only your own origins loaded.
- **Android components:** `exported` set explicitly and off unless needed, then permission-protected; `allowBackup="false"` or backup rules that exclude secrets; `debuggable` false in release.
- **iOS:** ATS on; sensitive screens hidden in the app switcher; no secrets on the pasteboard.
- **Sign-in:** OAuth with PKCE through the system browser (ASWebAuthenticationSession, Custom Tabs), not an embedded WebView; biometric unlock tied to a Keychain or Keystore key, not a boolean.
- **Logs:** no tokens or personal data in release logs.
- **Release build:** minification and obfuscation on, debug menus removed, signing key outside the repo.
- **Over-the-air updates (Expo, CodePush):** updates signed.
