// Preferências não sensíveis por navegador (ex.: empresa ativa).
// Pode falhar em janelas privadas ou com dados bloqueados: sempre com try/catch.
export function readPref(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePref(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    /* ignora: a aplicação funciona sem persistência */
  }
}

export function removePref(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    /* ignora */
  }
}
