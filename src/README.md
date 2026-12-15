# Mile Marker

A social network for truck drivers: a feed, open chat rooms, private messages, driver hazard reports,
live National Weather Service alerts and forecasts, a map of truck stops, rest areas and showers,
a services directory, and rookie tips with CDL schools.

One Node.js server, one SQLite database file, and a web app that installs to a phone's home screen.

## Run it on your computer

```bash
npm install
```

```bash
npm start
```

Open http://localhost:3000. `npm test` runs the end-to-end checks.

## Put it on the internet

Any host that runs a Docker container and gives you a **persistent disk** works (Fly.io, Render, Railway, a VPS).

1. Build and deploy the `Dockerfile`. Mount a persistent volume at `/data` (the database lives there).
2. Set the variables from `.env.example`. `ADMIN_EMAIL` is the email that becomes the moderator when it signs up. `CONTACT_EMAIL` is required by the weather and map data services.
3. Point your domain at the host and turn on HTTPS. Location ("Find me") and the home-screen install only work over HTTPS.
4. Sign up with your `ADMIN_EMAIL`. Reports from drivers appear under Me.
5. Edit `public/privacy.html` and `public/terms.html`: fill in the bracketed parts and have a lawyer review them.

Back up `/data/milemarker.db` regularly. It is the whole network.

## App stores

The app stores need accounts in your name: Apple Developer Program ($99 a year, needs a Mac with Xcode to build) and Google Play Console ($25 once). The `mobile/` folder is a Capacitor wrapper that puts the live site in a native app.

1. Deploy the site first. Put your domain in `mobile/capacitor.config.json` (`server.url`) and choose your `appId`.
2. In `mobile/`: `npm install`, then `npm run add:android` and `npm run add:ios`, then `npm run sync`.
3. Add the location permission text: `NSLocationWhenInUseUsageDescription` in the iOS `Info.plist`, and `ACCESS_FINE_LOCATION` in the Android manifest.
4. Build and upload from Android Studio and Xcode. Use `public/icons/icon-512.png` as the starting icon.

What reviewers look for, and where it is in the app:

| Requirement | Where |
| --- | --- |
| Privacy policy URL | `/privacy` |
| Terms with no tolerance for abuse | `/terms`, accepted at sign-up |
| Report content | Report button on posts, room messages, hazards, spots, drivers |
| Block users | Block button on posts and in private chats |
| Moderation | Admin review queue under Me: delete content, suspend driver |
| Delete account in the app | Me, Delete my account |
| Age | 18+ confirmed at sign-up |

Google Play alternative with no native project: package the installable web app with PWABuilder.

## Where the data comes from

- **Weather:** api.weather.gov (US only, free, no key). Cached for three minutes.
- **Map images:** OpenStreetMap's public tile server. Fine for getting started; its usage policy does not allow heavy traffic. Before you grow, sign up with a tile provider and set `TILE_URL`.
- **Truck stops, rest areas, showers, repair, truck parking:** OpenStreetMap, through the public Overpass servers, saved in the database for two weeks per map square. Coverage depends on what volunteers have mapped. These servers are shared and can refuse requests; `OVERPASS_URLS` takes a comma-separated list to try in order.
- **Hazards and recommended spots:** the drivers.

## Not built yet

- Password reset and email verification (needs an email sending service).
- Push notifications.
- End-to-end encryption of private messages. They are private to the two drivers in the app, but are stored readable in your database.
- Truck-legal routing (heights, weights, hazmat). The map shows places, not routes.
- Scaling past one server. SQLite on one machine handles thousands of drivers; beyond that, move to Postgres.

`prototype/` holds the first single-page version and is not used by the app.
