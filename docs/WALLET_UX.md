# Wallet & Identity Experience

Status: **built**. Logic is tested with a scripted wallet adapter (`src/test/fake-wallet.ts`) and
real server handlers; state A was also checked in a real browser without Adena. **Not yet verified
with a real Adena extension on onyx-1** (the in-app browser has no extension).

## Layers

| Layer | File | Responsibility |
|---|---|---|
| Adapter | `lib/wallet/adena-adapter.ts` | The only code that talks to Adena (`@adena-wallet/sdk` + documented `window.adena` fallbacks). Never throws to the UI; returns typed results. |
| State machine | `lib/wallet/wallet-state.ts` | Pure reducer: detection, connection, account/network, switch status, account-change and lost-connection flags. |
| Provider | `components/wallet/wallet-provider.tsx` | Effects: detection (with retry for late injection), silent restore, event subscriptions, focus re-checks, sign-in, sign-out, session refresh. |
| View model | `lib/wallet/login-view.ts` | `deriveLoginView()` maps wallet + auth + session to exactly one UI state. |
| Views | `wallet-flow-panel.tsx`, `wallet-guard.tsx`, `wallet-menu.tsx` | Presentational. Every state has a title, an explanation and a way forward. |

A connected wallet is **not** a session. Only `POST /api/auth/verify` with a valid ADR-036
signature creates one (see WALLET_AUTHENTICATION.md).

## States

| | State | Where | What the user sees / can do |
|---|---|---|---|
| A | Adena not installed | `/login` | Install link; "I've installed it" reloads. Mobile hint. |
| B | Disconnected | `/login`; banner in portals | What connecting does; **Connect with Adena** |
| C | Connection pending | `/login`; banner | "Approve the connection in Adena", where to find it, **Cancel**. 3-minute timeout → error state |
| D | Connection rejected | `/login`; banner | Explanation, **Try again** |
| E | Connected | `/login` | Account card (identicon, copyable address, network badge), **Sign in with Adena**, Disconnect |
| F | Account changed | `/login`, portals | Server session for the old account is ended immediately; "You switched accounts in Adena"; sign in as the new account |
| G | Network mismatch | `/login`; portal banner | Both networks named with chain IDs; **Switch to Gno Onyx Testnet**; sign-in is not offered |
| H | Switch pending / declined / not added | same | Button shows progress; a declined switch says so; an unknown network offers **Add … to Adena** |
| I | Wallet locked | `/login`; portal banner | "Unlock Adena in its own window. Never enter your wallet password on a website." |
| J | Unexpected disconnect | `/login`, portals | Session ended; "Your wallet disconnected"; reconnect |
| K | Authentication pending | `/login` | Three steps (preparing → waiting for signature → verifying), current one explained. 3-minute timeout |
| L | Authentication failed | `/login` | Message from the server's error catalogue, the error code, **Try again** |
| M | Verified | `/login` → portal | Redirects to the `next` path if the new session may open it, else the home portal |
| N | Pending verification | `/onboarding` | Pathway, submitted time, **Check status**, **Withdraw request** (confirmed in a dialog) |
| O | Access denied | any portal | Server-rendered by `PortalGate`: which state the wallet has, link to its own portal |

Also handled: Adena too old to sign (`SignArbitrary` missing), Adena without an account, server
unreachable (retry), identity service not configured (`NOT_CONFIGURED`).

## Onboarding steps

1 Welcome · 2 Connect · 3 Establish identity · 4 Choose pathway · 5 Verification · 6 Access

Steps 1–3 run on `/login`, 4–6 on `/onboarding`. Step 4 offers **student** or **staff** only.
Administrators never choose: admin access is recognised from the role registry at sign-in, and the
server sends them straight to `/admin`. Step 6 shows pending, verified/granted, or suspended. Staff
forms ask for department and position as information for the reviewer; they never select a role.

## Guards after sign-in

`WalletGuard` wraps every portal page and the onboarding flow:
- session gone (signed out elsewhere, expired, account switched, wallet disconnected) → page content
  replaced by an explanation and **Sign in again** (with `next`);
- locked / disconnected / wrong network → a banner with the fix; the session stays, and the wallet
  itself refuses to sign on the wrong network.

This is UX only. The server re-checks the session on every request.

## Sign-out

Account menu (top bar) and settings: **Sign out** (this session) and **Sign out everywhere**
(`POST /api/auth/logout?scope=all`, confirmed in a dialog). Disconnecting the wallet on `/login`
also ends the session.
