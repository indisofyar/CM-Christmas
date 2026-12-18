# Critical Mischief

The CM■. festive site: a 3D toy that shakes the logo into a new seasonal look with each click. Visitors can upload their own looks, which go live once approved at `/admin`.

## Run it locally

Needs Node 22 or newer. There is nothing to install.

    cp .env.example .env     # then set ADMIN_PASSWORD
    npm run dev              # http://localhost:3000, admin at /admin
    npm test

## Deploy on Railway

1. New project, deploy from this GitHub repo.
2. In the service's Variables, set `ADMIN_PASSWORD` to something long.
3. Attach a volume to the service, with `/data` as the mount path. Uploads are stored there. **Without it, every
   upload is lost on the next deploy** (the admin page shows a warning if it's missing).
4. In Settings, Networking, generate a domain.

Keep the service at one replica: uploads are stored as files on the volume.

## The list of looks

The server keeps one list of every look on the site: the ones built into the site (Glass, Snowball, Fir tree and
the rest) and the approved uploads. At `/admin` you can rename any look, change its credit, move it earlier or later,
and take it off the site or put it back. The site opens on the first look in the list.

The built-in looks' code is still in `public/index.html`, so they can't be deleted, only taken down. Their pictures are
in `public/thumbs`. To add a new built-in look, add it to `BUILTINS` in `server.js`: the server adds it to the end of
the list on its next start. `/?look=fir` opens the site on a given look.

## How uploaded looks work

- Each upload is a complete HTML page, made from `public/starter.html`. It is shown in a sandboxed frame, so it can't
  touch the site, its cookies or the admin, even when opened directly at `/v/<id>`.
- It can load libraries from jsDelivr, cdnjs, unpkg and Google Fonts. Everything else is blocked (`CDNS` in `server.js`).
- A look can use the webcam with `navigator.mediaDevices.getUserMedia()` as usual, video only. Browsers never give the
  camera to a sandboxed frame, so the site asks for it on the look's behalf and passes the picture in
  (`public/camera.js`). Visitors are asked once for the whole site; the camera stops when the look moves on, and is never used in the screensaver.
- The menu picture is taken from the preview when the visitor submits.
- So uploads fit in with the built-in looks, the server adds a small script to each page as it serves it (`bridge` in
  `server.js`). It tells the site whether the look is dark or light, so the menu, Screensaver, Make your own and the credit
  take the right colour, and passes on the arrow keys. It also gives the look `CriticalMischief.next()`: like clicking
  the logo in the built-in looks, it moves on. Looks that never call it can be left with the menu or the arrow keys.
- In the Screensaver, a look can show itself off: if it sets `CriticalMischief.play = async cursor => { … }`, the
  bridge runs it and the site's pretend cursor follows `cursor.moveTo`, `press`, `release` and `click`, which send real
  pointer events inside the look (real input waits meanwhile). It ends by calling `CriticalMischief.next()`. Looks
  without one get the site's own routine: a wait, a wander over the logo and a click.
- The starter (`public/starter.html`) asks for no buttons or text of the look's own, and for a click on the logo to move on.
- To fix an upload, open it at `/admin` and use Replace file. Its name, credit, picture and place stay the same.
- The set always opens on Glass and ends on the reindeer. Everything between is shuffled each time a look goes live, or with Shuffle now at `/admin`; looks can still be moved by hand there. A returning visitor sees the looks added since their last visit first, after Glass.
- A corrected file can also ship with the site: put it in `fixes/<id>.html`. On the next start it replaces that look's file once, as Replace file would; a later Replace file at `/admin` is kept until the fix itself changes.
- Limits: 6 MB a file, 10 uploads an hour per visitor, 100 waiting for approval at once.

## Notifications about new looks

At `/admin`, **Turn on notifications** makes the browser show a notification whenever someone sends in a new look,
even with the admin page closed (as long as the browser is running). Clicking it opens `/admin`. Turn it on in each
browser you want them in; **Send a test** checks it works. It doesn't work in incognito windows. On an iPhone, add
`/admin` to the Home Screen first, and turn it on from there.

It uses Web Push: the server makes its own signing key on first start and keeps it, with the browsers that turned
notifications on, in `push.json` on the volume. There's nothing to set up.

## Files

- `server.js`: the whole server
- `public/index.html`: the site and the built-in looks' code
- `public/thumbs`, `public/icons`: the built-in looks' pictures, and the favicon
- `public/community.js`, `community.css`: uploaded looks and the Make your own panel
- `admin/`: the approval page
