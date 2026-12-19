# VNHAX Welcome Bot

Discord bot za welcome / leave poruke + praćenje invitova. Radi 24/7 kad ga hostuješ (VPS, Discloud, Railway...).

## Šta radi

**Kad neko uđe na server:**
```
👋 Welcome: @NoviČlan
📨 Invited By: @KoGaJeInviteovao
📊 Total Invites: 7

You are Best With VNHAX, Enjoy in Community.
```

**Kad neko izađe:**
```
🚪 Goodbye: @Član
📨 Invited By: @KoGaJeInviteovao
📊 Joined: prije 3 dana · Members Now: 214

You are Best With VNHAX, Enjoy in Community.
```

`Total Invites` = koliko je taj lik ukupno doveo ljudi preko svih svojih invite linkova.

## Setup

### 1. Napravi bota

1. https://discord.com/developers/applications → **New Application**
2. lijevo **Bot** → **Reset Token** → kopiraj token
3. Na istoj strani uključi **SERVER MEMBERS INTENT** (obavezno, bez toga bot ne vidi ko ulazi)
4. **OAuth2 → URL Generator** → scope `bot` → permissions:
   - `View Channels`
   - `Send Messages`
   - `Manage Server` (potrebno za čitanje invite linkova)
5. Otvori generisani link i dodaj bota na svoj server

### 2. Ubaci token

Kopiraj `.env.example` u `.env` i zalijepi token:

```
DISCORD_TOKEN=tvoj_token_ovdje
PORT=3000
```

### 3. Ubaci ID kanala

U Discordu: **User Settings → Advanced → Developer Mode ON**, pa desni klik na kanal → **Copy Channel ID**.

Otvori `config.json`:

```json
{
  "welcomeChannelId": "123456789012345678",
  "leaveChannelId": "123456789012345678",
  "emojis": {
    "welcome": "👋",
    "invited": "📨",
    "total": "📊",
    "leave": "🚪"
  },
  "brandFooter": "You are Best With VNHAX, Enjoy in Community."
}
```

Ako hoćeš svoj custom emoji sa servera, zalijepi ga u formatu `<:welcome:123456789012345678>`
(napiši emoji u chat sa `\` ispred, npr. `\:welcome:`, pa kopiraj).

### 4. Pokreni

```bash
npm install
npm start
```

Ako piše `[ready] ImeBota#0000 online` — radi.

## 24/7 hosting

Bot mora negdje živjeti non-stop. Tri realne opcije:

**A) VPS (najstabilnije)**
```bash
npm i -g pm2
pm2 start index.js --name vnhav-bot
pm2 save
pm2 startup
```
`pm2 startup` ispiše jednu komandu — pokreni je i bot se diže sam nakon reboota.

**B) Discloud / Railway / Render (besplatno-ish)**
- Upload folder (bez `node_modules`)
- Start command: `node index.js`
- Ubaci `DISCORD_TOKEN` u env varijable
- `PORT` env varijabla se koristi za keep-alive HTTP server (Render ga traži)

**C) Windows / tvoj PC**
Bot radi dok je PC upaljen. Za auto-start koristi Task Scheduler sa `npm start` u folderu bota.

> Keep-alive server u `index.js` sluša `PORT` i vraća `online` — to drži besplatne hostove (Render/Replit) budnim.

## Napomene

- Bot mora imati **Manage Server** da bi čitao invite linkove. Bez toga welcome radi ali `Invited By` i `Total Invites` pokazuju `Unknown`.
- Invite brojanje se resetuje ako neko obriše svoj invite link — to je Discord ograničenje, ne bug.
- `data/joins.json` pamti ko je koga doveo, tako da leave poruka ima podatke i nakon restarta bota.
- Prvi join poslije restarta bota: cache se puni na `ready`, tako da diff radi normalno.

---

# Verifikacija + sajt (VNHAX Verify)

Sve je u istom botu i istom procesu: `npm start` pokreće bota i web sajt na `PORT` (default 3000).

## Sta radi

- `/verifypanel role:@Member` — postavi member rolu i posalji panel sa VERIFY dugmetom (otvara sajt).
- Nov clan koji udje dobija **Unverified** rolu (podesis je u dashboardu ili `/verifyconfig` prikazuje).
- Korisnik klikne VERIFY → jedan klik, bez kucanja koda → Discord OAuth (`identify`, `email`, `guilds.join`).
- Bot automatski ubaci korisnika u server, skine Unverified i da mu Member rolu; vraca se stranica sa zelenim "Success" toastom.
- Racun (Discord ID, username, email, token) se cuva u `data/verify.db` (tokeni sifrirani AES-256-GCM).
- `/verified` — lista zadnjih verifikovanih racuna.
- `/pull user:@Clan` — vrati jednog verifikovanog clana u server (i u backup server ako je podesen) + rola.
- `/pullall` — vrati sve verifikovane clanove (0.5s pauza izmedju svakog zbog Discord rate limita).
- `/verifyconfig` — prikazi podesavanja.
- Sajt: `/dashboard` — login preko Discorda, lista servera gdje imas Manage Server, podesavanja (Unverified rola, Member rola, kanal, backup server, minimalna starost racuna), lista racuna, Pull / Pull all / Delete dugmad.

## Podesavanje (jednom)

1. https://discord.com/developers/applications → tvoja aplikacija → **OAuth2**:
   - kopiraj **Client ID** i **Client Secret** u `.env` (`DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`)
   - u **Redirects** dodaj: `http://localhost:3000/auth/callback` (ili `https://tvoj-domen/auth/callback` ako je hostovano)
   - scopeovi koje bot trazi: `identify`, `email`, `guilds.join`
2. `.env`:
   ```
   DISCORD_TOKEN=...
   PORT=3000
   DISCORD_CLIENT_ID=...
   DISCORD_CLIENT_SECRET=...
   PUBLIC_URL=http://localhost:3000
   TOKEN_SECRET=neki_dugacak_random_string
   ```
   `PUBLIC_URL` mora biti tacno isti host kao Redirect URL (za lokalno `http://localhost:3000`, za hosting https domen).
3. Bot treba permission **Manage Roles** i njegova rola mora biti **iznad** member role.
4. `npm install` pa `npm start`.
5. U Discordu: `/verifypanel role:@Member` → panel se posalje u trenutni kanal (ili `channel:#kanal`).
6. Za backup server: bot mora biti clan i tog servera, a ti ga podesis u dashboardu (Backup server).

## Napomene

- Token vazi dok korisnik ne promijeni lozinku ili ne ukloni aplikaciju; refresh token produzi pri svakom pullu. Ako je token opozvan, pull javi "token revoked — user must verify again".
- Pull radi samo u serverima gdje je bot clan.
- `data/` je u `.gitignore` — baza i tokeni ne idu u git.
- Na hostingu (Render/Railway/VPS) postavi `PUBLIC_URL` na javni https URL i dodaj `/auth/callback` u Discord OAuth2 Redirects.

## Deploy na Render (GitHub → Render)

1. Napravi prazan repo na GitHubu (npr. `vnhav-bot`) i ovaj folder gurni u njega (`.env` i `data/` su u `.gitignore`, ne idu na GitHub).
2. Render Dashboard → **New → Blueprint** → izaberi repo. Render procita `render.yaml` i napravi web service `vnhav-verify`.
3. U Render Environment upiši vrijednosti za: `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `TOKEN_SECRET`.
4. `PUBLIC_URL` i `VERIFY_URL` u `render.yaml` su `https://vnhav-verify.onrender.com` — ako Render dodeli drugo ime, upiši stvarni URL u oba polja.
5. Discord Developer Portal → OAuth2 → Redirects → dodaj `https://<tvoj-render-url>/auth/callback`.
6. Bot na Renderu treba iste permisije kao lokalno: Manage Roles, Manage Server, View Audit Log, i slanje poruka u log kanale.

Napomene za besplatni plan:
- Render free web service spava posle 15 min bez posjeta → bot se ugasi. Drži ga budnim besplatnim pingom (npr. UptimeRobot na `/` svakih 5 min).
- Free plan nema trajni disk → `data/verify.db` se resetuje na svakom deployu/restartu (verifikovani računi i podešavanja iz dashboarda se izgube). Za trajni disk prebaci na Starter plan i odkomentarisi `disk:` blok u `render.yaml`.
