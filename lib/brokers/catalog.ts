// Broker catalogue (client-safe: no secrets, no server imports).

export type BrokerId = "icici" | "kotak" | "dhan" | "zerodha" | "upstox" | "angel" | "fyers";

export type FieldDef = { key: string; label: string; type?: "text" | "password" | "tel"; placeholder?: string; help?: string; store: boolean; inputMode?: "numeric" | "text" };

export type BrokerInfo = {
  id: BrokerId;
  name: string;
  api: string;
  stage: "ready" | "beta";
  /** user-app = each user registers their own API app (keys entered here); form = direct login form. */
  mode: "redirect-user-app" | "form";
  fields: FieldDef[];
  features: { history: boolean; quotes: boolean };
  steps: string[];
  note?: string;
  /**
   * Optional TradestXPro platform app (server environment keys). When all are set, users connect
   * with one click and the own-app fields are not needed; otherwise each user enters their own app's keys.
   */
  platformKeys?: string[];
};

export const CALLBACK_PATH = (id: BrokerId) => `/api/brokers/${id}/callback`;

export const BROKERS: BrokerInfo[] = [
  {
    id: "icici",
    name: "ICICI Direct",
    api: "Breeze API",
    stage: "ready",
    mode: "redirect-user-app",
    fields: [
      { key: "appKey", label: "App Key", store: true, help: "From api.icicidirect.com → View Apps" },
      { key: "secretKey", label: "Secret Key", type: "password", store: true },
    ],
    features: { history: true, quotes: true },
    steps: [
      "Log in at api.icicidirect.com and open “Register an App”.",
      "Redirect URL: https://www.tradestxpro.com/api/brokers/icici/callback",
      "Primary IP: your current internet IP (search “what is my IP”).",
      "Copy the App Key and Secret Key here, then click Connect — you'll log in on ICICI's page.",
    ],
    note: "ICICI requires a fresh login each day.",
  },
  {
    id: "kotak",
    name: "Kotak Securities",
    api: "Neo Trade API",
    stage: "ready",
    mode: "form",
    fields: [
      { key: "consumerKey", label: "Neo API token (consumer key)", type: "password", store: true, help: "Neo app/web → Invest → Trade API → Generate application" },
      { key: "ucc", label: "Client code (UCC)", store: true, help: "Profile section in the Neo app" },
      { key: "mobile", label: "Registered mobile", type: "tel", placeholder: "+91…", store: true },
      { key: "totp", label: "TOTP (6 digits)", inputMode: "numeric", store: false, help: "From your authenticator app (register TOTP once on Kotak's Trade API page)" },
      { key: "mpin", label: "MPIN", type: "password", inputMode: "numeric", store: false, help: "Sent to Kotak only to log in — never stored" },
    ],
    features: { history: false, quotes: true },
    steps: [
      "In the Kotak Neo app or website: Invest → Trade API → generate an application and copy the token.",
      "Register TOTP once at kotaksecurities.com/platform/kotak-neo-trade-api and scan the QR in Google/Microsoft Authenticator.",
      "Enter the details here with today's TOTP and your MPIN.",
    ],
    note: "Kotak's API has no historical candles, so charts keep using NSE end-of-day data; live quotes come from Kotak.",
  },
  {
    id: "dhan",
    name: "Dhan",
    api: "DhanHQ API v2",
    stage: "ready",
    mode: "redirect-user-app",
    fields: [
      { key: "clientId", label: "Dhan Client ID", store: true, help: "Shown under My Profile on web.dhan.co" },
      { key: "apiKey", label: "API key", store: true, help: "web.dhan.co → My Profile → DhanHQ Trading APIs → API key" },
      { key: "apiSecret", label: "API secret", type: "password", store: true },
    ],
    features: { history: true, quotes: true },
    steps: [
      "Log in at web.dhan.co → My Profile → “DhanHQ Trading APIs” and choose API key.",
      "Enter an app name and the Redirect URL: https://www.tradestxpro.com/api/brokers/dhan/callback",
      "Copy your Client ID, the API key and the API secret here, then continue — you'll log in on Dhan's page.",
    ],
    note: "Dhan sessions last 24 hours, then you log in on Dhan's page again. Market-data APIs may need the Data API plan on your Dhan account.",
  },
  {
    id: "zerodha",
    name: "Zerodha",
    api: "Kite Connect",
    stage: "beta",
    mode: "redirect-user-app",
    fields: [
      { key: "apiKey", label: "API key", store: true, help: "developers.kite.trade → My apps → your app" },
      { key: "apiSecret", label: "API secret", type: "password", store: true },
    ],
    features: { history: true, quotes: false },
    steps: [
      "Log in at developers.kite.trade and create a Connect app (Kite Connect is a paid Zerodha subscription).",
      "Redirect URL: https://www.tradestxpro.com/api/brokers/zerodha/callback",
      "Copy the API key and API secret here, then continue to Zerodha's login page.",
    ],
    note: "Charts use Zerodha history (needs the historical-data add-on). Live quotes and option chains on TradestXPro currently come from ICICI, Dhan or Kotak.",
    platformKeys: ["KITE_API_KEY", "KITE_API_SECRET"],
  },
  {
    id: "upstox",
    name: "Upstox",
    api: "Upstox API v2",
    stage: "beta",
    mode: "redirect-user-app",
    fields: [
      { key: "clientId", label: "API key", store: true, help: "account.upstox.com/developer/apps → your app" },
      { key: "clientSecret", label: "API secret", type: "password", store: true },
    ],
    features: { history: true, quotes: false },
    steps: [
      "Log in at account.upstox.com/developer/apps and create a new app.",
      "Redirect URL: https://www.tradestxpro.com/api/brokers/upstox/callback",
      "Copy the API key and API secret here, then continue to Upstox's login page.",
    ],
    note: "Charts use Upstox history. Live quotes and option chains on TradestXPro currently come from ICICI, Dhan or Kotak.",
    platformKeys: ["UPSTOX_CLIENT_ID", "UPSTOX_CLIENT_SECRET"],
  },
  {
    id: "angel",
    name: "Angel One",
    api: "SmartAPI",
    stage: "beta",
    mode: "form",
    fields: [
      { key: "apiKey", label: "SmartAPI API key", store: true, help: "smartapi.angelbroking.com → My Apps → your app" },
      { key: "clientCode", label: "Client ID", store: true, help: "Your Angel One client ID (e.g. A123456)" },
      { key: "pin", label: "PIN", type: "password", inputMode: "numeric", store: false, help: "Your Angel One login PIN — sent to Angel One only, never stored" },
      { key: "totp", label: "TOTP (6 digits)", inputMode: "numeric", store: false, help: "From your authenticator app" },
    ],
    features: { history: true, quotes: true },
    steps: [
      "Log in at smartapi.angelbroking.com and create an app (Redirect URL: https://www.tradestxpro.com/api/brokers/angel/callback; Primary static IP: your IPv4 from api.ipify.org).",
      "Enable TOTP once at smartapi.angelbroking.com/enable-totp and scan the QR code with Google or Microsoft Authenticator.",
      "Enter the API key, client ID, PIN and today's TOTP here. TradestXPro only reads data and never places orders.",
    ],
    note: "Supplies live quotes, option chains (with Angel One Greeks and IV), 5-level depth and chart history. OI change is computed against the previous session's NSE OI. Sessions end daily: log in again each morning.",
    platformKeys: ["ANGEL_API_KEY"],
  },
  {
    id: "fyers",
    name: "Fyers",
    api: "Fyers API v3",
    stage: "beta",
    mode: "redirect-user-app",
    fields: [
      { key: "appId", label: "App ID", store: true, help: "myapi.fyers.in → Dashboard → your app (looks like XXXX-100)" },
      { key: "secretKey", label: "Secret ID", type: "password", store: true },
    ],
    features: { history: true, quotes: false },
    steps: [
      "Log in at myapi.fyers.in and create an app with data permissions.",
      "Redirect URL: https://www.tradestxpro.com/api/brokers/fyers/callback",
      "Copy the App ID and Secret ID here, then continue to Fyers' login page.",
    ],
    note: "Charts use Fyers history. Live quotes and option chains on TradestXPro currently come from ICICI, Dhan or Kotak.",
    platformKeys: ["FYERS_APP_ID", "FYERS_SECRET"],
  },
];

export const BROKER_BY_ID = Object.fromEntries(BROKERS.map((b) => [b.id, b])) as Record<BrokerId, BrokerInfo>;

export function isBrokerId(v: string): v is BrokerId {
  return Object.hasOwn(BROKER_BY_ID, v);
}
