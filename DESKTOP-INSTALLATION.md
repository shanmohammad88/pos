# Shan Retail POS — Windows Desktop Build

## Current status

The Electron desktop shell and local SQLite service are in place. The existing React screens still use browser localStorage for their business records. Do not deploy this build to a paying shop until those screens have been migrated to SQLite and backup/restore plus transaction-safe checkout have been completed and tested.

## Development on Windows 11

Install a supported Node.js LTS release, then run:

```powershell
npm install
npm run desktop:dev
```

This starts Vite and opens the Electron desktop window. The local API listens on 127.0.0.1:3001 during development.

## Build the Windows installer

Build on a Windows 11 x64 machine:

```powershell
npm install
npm run desktop:build
```

The NSIS installer is written to the `release/` directory. The installer creates Start Menu and desktop shortcuts and allows the installation directory to be selected.

## Kuwait currency configuration

The initial shop currency is Kuwaiti Dinar (KWD), formatted with three decimal places (1 KWD = 1,000 fils). Product prices, bills, receipts, discounts, returns, expenses and profit reports display KWD. New installations start with an empty product catalogue; enter the client's real KWD prices before trading. If migrating data from an older INR-configured browser build, do not simply relabel those amounts as KWD. Review the data and agree on an explicit conversion/migration before importing it.

## Local data location

The SQLite database is stored outside the installation folder:

`%APPDATA%\\ShanRetailPOS\\data\\retail-pos.sqlite`

This is intended to preserve database files across normal application upgrades and uninstall operations. The installer is configured not to delete app data when uninstalling. Always make and verify a separate backup before uninstalling, repairing, or replacing a shop installation.

## Hardware notes

- Touchscreen: the desktop window opens maximized and retains a minimum usable window size.
- USB/Bluetooth scanners: keyboard-emulation scanners should type into the POS barcode field as they do in a browser.
- Receipt and label printers: Windows-installed printers are used by the Chromium print dialog. Verify paper size, margins, printer driver, and label calibration at the shop.
- The local API binds to 127.0.0.1 and is not exposed to other computers on the shop network.

## Release checklist before client delivery

- Migrate products, customers, inventory, sales, returns, expenses and settings from localStorage to SQLite.
- Implement atomic checkout and duplicate-submission protection.
- Implement scheduled/manual backup and a tested restore flow.
- Add first-run shop setup and a clear data-location/backup screen.
- Test install, launch, update, uninstall/reinstall, Windows user permissions and recovery.
- Test the actual touchscreen, scanner, receipt printer and label printer on the target terminal.
- Build and sign a production installer; keep a versioned release and rollback plan.
