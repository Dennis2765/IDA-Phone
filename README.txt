IDA PHONE APP, STAGE 1  (Dec 7, 2026)
=====================================

What stage 1 does
  - Pair with an IDA: scan IDA's QR code (or paste the pairing text, or pick a
    picture/screenshot of the code). Makes the pairing package for IDA.
  - Gatherings: pick many pictures and videos at once, add more later,
    duplicates are skipped, the X removes one (with Undo). Several gatherings,
    each with its own name (tap the name to rename it).
  - Send: choose the IDA and the package size (Email 15 MB at 1600 px,
    Cloud 250 MB at full size, or your own), Make packages, then Share or
    Save each package. IDA imports them as one import.
  - Each picture's own date and GPS are read from the file and sent to IDA.
    Pictures are always sent upright. Only MP4 and MOV videos are accepted.
  - Settings: phone name, paired IDAs, open a lists file, package sizes,
    auto-clear of sent gatherings.
  Later stages: documenting (people, place, category, event, story),
  recordings, face frames.

TEST IT ON THIS COMPUTER FIRST (Chrome or Edge)
  1. Double-click C:\IDA\PhoneApp\index.html. It opens in your browser and
     looks like a phone screen.
  2. Tap Pair with an IDA. In IDA open Paired Phones, Pair a Phone, then
     Copy pairing text on the QR page. In the app choose Paste code, paste,
     Use it. Name it something like "Laptop test" and choose Pair.
  3. Save pairing package. It lands in Downloads. Move it to IDA's
     Exchange\Incoming folder and open it in IDA, as with the test phone.
  4. Back in the app: New gathering, pick some pictures and a video.
     Try picking one again (it should say "already in this gathering").
  5. Send, pick Email or Cloud, Make packages, Save each package.
     Put them in Exchange\Incoming and import them in IDA.
  The app keeps its data in this browser, for this file location only.
  On the computer the camera is not needed; Paste code does the same job.

PUTTING IT ON THE PHONE (GitHub Pages)
  A phone can only install the app from a web address (https), so the files
  in this folder go on a free GitHub Pages site. Only the app's code goes
  there; no picture, name or key ever does. Steps (about 15 minutes):
  1. Make a free account at https://github.com/signup
  2. Click + (top right) > New repository. Name: ida-phone. Public.
     Tick "Add a README file". Create repository.
     (A free account can only publish Pages from a public repository. The
     code has nothing private in it.)
  3. In the repository: Add file > Upload files. Drag in EVERYTHING inside
     C:\IDA\PhoneApp (including the lib and icons folders). Commit changes.
  4. Settings > Pages. Source: Deploy from a branch. Branch: main, / (root).
     Save. After a minute or two the page shows the address, like
     https://YOURNAME.github.io/ida-phone/
  5. On the iPhone open that address in Safari, tap Share, then
     Add to Home Screen. On Android open it in Chrome, menu, Install app.
     Open the app from the Home Screen icon from then on (on iPhone this
     also keeps its storage safe).
  To update the app later, upload the changed files the same way.

Files
  index.html, app.css, app.js   the app
  media.js                      picture/video reading, resizing, dates, GPS
  phonecore.js                  encryption and package format (shared with
                                the test phone; same IDAENC01 packages)
  sw.js, manifest.webmanifest   lets the phone install it and run offline
  lib\                          JSZip and jsQR (see lib\THIRD-PARTY.txt)
  icons\                        app icons
