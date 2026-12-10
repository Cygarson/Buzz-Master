import { APP_VERSION } from '../version';

export async function checkForAppUpdateAndReload(force = false): Promise<boolean> {
  try {
    const res = await fetch(`/version.json?ts=${Date.now()}`, {
      cache: 'no-store',
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { version?: string } | null;
    if (!data?.version || data.version === APP_VERSION) {
      return false;
    }

    const reloadKey = `buzz-master:reloaded:${data.version}`;
    if (!force && sessionStorage.getItem(reloadKey)) {
      return false;
    }

    sessionStorage.setItem(reloadKey, '1');
    const url = new URL(window.location.href);
    url.searchParams.set('v', data.version);
    window.location.replace(url.toString());
    return true;
  } catch {
    return false;
  }
}
