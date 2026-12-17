# QuickShifter — app Android e iOS

La stessa app del sito (`QuickShifter_v5.html`), impacchettata con **Capacitor** come app nativa.
Il Bluetooth verso la centralina, il GPS, lo schermo acceso durante la registrazione, la rotazione
del cruscotto e l'esportazione GPX usano i plugin nativi, perché nelle WebView di Android e iOS
le rispettive API web mancano o funzionano male (su iOS il Web Bluetooth proprio non esiste).

Il protocollo BLE (UUID, JSON, OTA) è identico: **il firmware della centralina non va toccato**.

## Struttura

| Percorso | Cosa contiene |
|---|---|
| `src/index.html` | L'app (il tuo HTML, con le modifiche per il Bluetooth nativo). **È il file da modificare.** |
| `src/native-bridge.js` | Ponte verso i plugin nativi. Nel browser non fa nulla. |
| `scripts/build-web.mjs` | Crea `www/` (HTML + ponte + Leaflet e font in locale). |
| `android/`, `ios/` | Progetti nativi generati da Capacitor (permessi, icone, firma). |
| `assets/` | Icona e splash sorgente (`npm run assets` le rigenera per Android e iOS). |
| `.github/workflows/build.yml` | Compila APK e IPA su GitHub, gratis. |

## Ottenere APK e IPA senza installare nulla (GitHub Actions)

1. Crea un repository su GitHub (anche privato) e caricaci **tutto il contenuto** di questa cartella,
   compresa la cartella nascosta `.github`. Il modo più semplice è GitHub Desktop, oppure:
   ```
   git init && git add . && git commit -m "App QuickShifter"
   git branch -M main
   git remote add origin https://github.com/TUO-UTENTE/quickshifter-app.git
   git push -u origin main
   ```
2. Su GitHub apri **Actions**: la build parte da sola (circa 10 minuti).
3. A fine build, in fondo alla pagina, sezione **Artifacts**:
   - `QuickShifter-android` → `QuickShifter.apk`
   - `QuickShifter-ios` → `QuickShifter-unsigned.ipa`

Ogni push successivo rifà le build. Puoi anche avviarla a mano: Actions → *Build app* → *Run workflow*.

## Installare

**Android**: copia `QuickShifter.apk` sul telefono, aprilo e consenti "Installa app sconosciute".
L'APK è firmato con una chiave di prova fissa, quindi le versioni nuove si installano sopra le vecchie
senza perdere tragitti e piste.

**iPhone**: Apple non permette di installare un IPA senza firma. Due strade:
- **Gratis**: [Sideloadly](https://sideloadly.io) o AltStore da PC/Mac, con il tuo Apple ID. L'app va
  rifirmata ogni 7 giorni (limite Apple per gli account gratuiti). Sull'iPhone va attivata
  Impostazioni → Privacy e sicurezza → Modalità sviluppatore.
- **Con un Mac**: `npm install && npm run sync && npx cap open ios`, poi in Xcode scegli il tuo
  account in *Signing & Capabilities* e premi Run col telefono collegato.

## Lavorare in locale (facoltativo)

Servono Node.js 24+, poi Android Studio (per Android) o Xcode su Mac (per iOS).
```
npm install
npm run sync            # ricrea www/ e la copia dentro android/ e ios/
npx cap open android    # oppure: npx cap open ios
```
Dopo ogni modifica a `src/index.html`: `npm run sync`.

Per pubblicare anche il **sito web** aggiornato, carica il contenuto di `www/` (dopo `npm run build`):
`index.html` da solo non basta più, perché ora carica `native-bridge.js` e `vendor/`.

## Pubblicare sugli store (più avanti)

- **ID app**: `com.alessandrobuemi.quickshifter` (in `capacitor.config.json`, `android/app/build.gradle`
  e nel progetto Xcode). Se lo vuoi diverso, cambialo **prima** della prima pubblicazione: dopo non si può più.
- **Versione**: `versionCode`/`versionName` in `android/app/build.gradle`, *Version/Build* in Xcode.
  Ogni invio allo store richiede un numero più alto.
- **Google Play** (25 $ una tantum): crea una chiave di rilascio
  `keytool -genkeypair -v -keystore release.jks -alias quickshifter -keyalg RSA -keysize 2048 -validity 10000`
  e conservala bene (senza, l'app non si può più aggiornare). Su GitHub → Settings → Secrets → Actions aggiungi
  `ANDROID_KEYSTORE_BASE64` (il file in base64: `base64 -w0 release.jks`), `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. La build produrrà anche `QuickShifter-release.aab` da caricare su Play Console.
- **App Store** (99 $ l'anno): serve un account Apple Developer e la firma in Xcode
  (Product → Archive → Distribute). Il workflow si può estendere con certificati nei Secrets quando servirà.
- Entrambi gli store chiedono una **privacy policy** che spieghi l'uso di posizione e Bluetooth
  (i dati restano sul telefono).

## Limiti noti

- Con lo schermo spento il sistema sospende l'app: durante la registrazione lo schermo resta acceso
  apposta. La registrazione in background vera richiederebbe un plugin GPS dedicato.
- Le mappe (OpenStreetMap/Esri), la ricerca luoghi, il percorso su strada e il download del firmware
  richiedono internet. Il resto funziona offline.
