IDA COMPANION - the phone app for IDA  (version 1.0.26, Dec 9 2026)
===================================================================

The app:   https://toolchestsoftware.github.io/IDA-Phone/   (open on the phone, Add to Home Screen)
The files: https://github.com/ToolChestSoftware/IDA-Phone   (upload changed files here)
The full step-by-step user guide is in the app itself: Help (top right of its home screen).

What it does
  - Pair with an IDA (QR code from IDA: Exchange Center > Paired Phones > Pair a Phone).
  - Lists file from IDA: names, places, events and categories to pick from.
    The first IDA a phone pairs with is its Primary IDA, and the phone is that IDA's
    Primary Phone. IDA sends lists ONLY to its Primary Phone; in any other IDA the
    phone is a Secondary Phone (sends pictures, gets no lists, category 1 Undocumented).
  - Gatherings: pick many pictures and videos, or take pictures in the app (date and GPS kept).
    Pictures already sent before are recognised (Skip or Add anyway).
  - Documenting each picture: title, date, place, several categories, several people
    (tick many at once; "belongs to"), face frames, events (the gathering's event plus
    others for one picture), written story (keyboard dictation) and voice recordings
    with speakers.
  - Events: the gathering as an event from the lists or a new one (title, date, place,
    story, recordings).
  - Send: locked packages only that IDA can open; Email (15 MB, 1600 px) or Cloud
    (250 MB, full size). Share by Google Drive or email.
  - IDA (Import > From my phone) imports a whole send at once from Downloads, Exchange
    Incoming or the folder it last used (e.g. G:\My Drive), then moves the packages to
    Exchange Incoming. Undated pictures get the import date + Needs Date; pictures IDA
    already has are marked Needs Duplicate Review.

Updating the app
  1. Change the files in C:\IDA\PhoneApp.
  2. Change VERSION at the top of sw.js (and APP_VERSION at the top of app.js).
  3. Upload the changed files to the GitHub repository (Add file > Upload files).
  4. On the phone close the app fully and reopen it (sometimes twice).
  On an iPhone never delete the Home Screen icon to "refresh" it: that also deletes the
  app's pairing, gatherings and lists.

TEST ON THIS COMPUTER (Chrome or Edge)
  Double-click C:\IDA\PhoneApp\index.html. It looks like a phone screen. Pair with Paste
  code (IDA's Pair a Phone > Copy pairing text). The data is kept in that browser only.

Files
  index.html, app.css, app.js   the app
  media.js                      picture/video reading, resizing, dates, GPS
  phonecore.js                  encryption and package format (shared with
                                the test phone; same IDAENC01 packages)
  sw.js, manifest.webmanifest   lets the phone install it and run offline
  lib\                          JSZip and jsQR (see lib\THIRD-PARTY.txt)
  icons\                        app icons
