# Hosting

`bun run build` writes the site to `artifacts/site`. Any web server for static files can serve that folder.

## Serve

- Send the headers in `shell/build/headers.ts` with every response, also with a missing file.
- Send `.wasm` files as `application/wasm`.
- Don't cache `engines/dotnet/_framework/dotnet.js`, `engines/gamemaker/_framework/dotnet.js`, `engines/lua/part-worker.js`, `engines/lua/unluac_wasm.js` and `engines/native/module.json` for long. The other files beside them get new names when they change.
- Send a file's `.br` copy to a browser that accepts brotli.
- Keep serving `engines/native/source` with the native module, for Rizin's LGPL.

On Apache, `htaccess` in this folder does all of that.

```sh
cp host/htaccess artifacts/site/.htaccess
```

## Check

```sh
bun release/check-live.ts https://your.site
```

## This site

The site runs on Uberspace 8. Apache serves it from `/var/www/virtual/decomp/html`.

### Deploy

- A version tag starts the deploy in GitHub Actions. It waits until I approve it.
- The deploy doesn't run the tests again. GitHub only merges a pull request into main after its CI passed on a branch that's up to date with main.
- Each version gets its own folder in `releases`. `html` links to the live one.
- `receive-deploy.sh` checks a new version, then switches the link. The last 3 versions stay on the host.
- The deploy key can only upload and switch. It can't run commands or read files.
- The host's checks keep a release from running code on the host or reading its files. They don't check what the release's scripts do in a visitor's browser, so whoever has the deploy key decides what the site serves.

### Files

- `htaccess` sends the site's headers, serves `.wasm` files right and turns PHP off.

The day the server is paid until and its monthly price are in `balance.json` in the live release, like `{"paidUntil": "2027-02-01", "price": "9.00"}`. I write it by hand on the host, and each deploy copies it into the new release. The Support tab counts the months from a visitor's today to that day.
