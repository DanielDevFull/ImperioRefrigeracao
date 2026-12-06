/** Endereço público do sistema: o configurado ou, na falta dele, o domínio de produção do Vercel. */
export function appBase() {
  const configured = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
  if (configured) return configured;
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return vercel ? `https://${vercel}` : "";
}

/** Link absoluto para uma rota do sistema (vazio se o endereço público não estiver configurado). */
export function appUrl(path: string) {
  const base = appBase();
  return base ? `${base}${path.startsWith("/") ? path : `/${path}`}` : "";
}
