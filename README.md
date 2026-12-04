# Watch Party

Watch YouTube, a video link or a movie file in sync with friends, with a built-in video call.

- Anyone in the room can play, pause or skip, and it happens for everyone.
- Late joiners jump straight to where the room is. Anyone who drifts more than 2 seconds gets pulled back automatically.
- **YouTube:** paste any link (watch, youtu.be, shorts, live).
- **Video link:** any direct .mp4 or .webm URL.
- **Movie file:** each person picks their own copy of the same file. The app syncs the playback, and the file never gets uploaded anywhere.
- **Video call:** cameras and mics for small groups (works best with up to about 5 people).

## Run it on your computer

1. Install Node.js (the LTS version) from nodejs.org.
2. Unzip this folder, open a terminal in it, and run:
   ```
   npm install
   npm start
   ```
3. Open http://localhost:3000. To test, open a second browser window and join the same room.

Friends can't reach `localhost`, so to watch with other people, put it online (below).

## Put it online for free (Render)

1. Create a new repository on GitHub (for example `watch-party`) and upload these files.
   Don't upload the `node_modules` folder.
2. Go to render.com, sign in with GitHub, and choose **New → Web Service**.
3. Pick the repository and use these settings:
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: Free
4. Click **Create Web Service**. After a minute or two you'll get a link like
   `https://watch-party-xxxx.onrender.com`. Share that link with your friends.

On the free plan, the app goes to sleep after about 15 minutes with nobody using it. The first visit after that takes 30 to 60 seconds to wake it up.

## If the video call won't connect

Most home Wi-Fi works as is. Some phone networks and work or school Wi-Fi block direct connections. To fix that, add a TURN server: get a free one (for example from metered.ca), then add these environment variables in Render under **Environment**:

```
TURN_URL=turn:your-turn-host:80,turn:your-turn-host:443
TURN_USERNAME=...
TURN_CREDENTIAL=...
```

## Coming later: Netflix, Disney+, Hulu

Those services don't let a web page control their player, so syncing them needs a Chrome extension (that's how Teleparty works). Every viewer also needs their own subscription. That would be phase 2, and it could use this same server.

## Files

- `server.js`: rooms, playback state, and video-call signaling (Express + Socket.IO)
- `public/index.html`, `home.js`: the start page (create or join a room)
- `public/room.html`, `app.js`: the room (player sync and video call)
- `public/style.css`: the styles
