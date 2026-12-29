// Comandos de barra que o chat deixa passar. Os do servidor vão como `userCommand {id}` (pacote 0xAA);
// os números são os `COMMAND_IDS` de brp/handler/usercommandhandlers.
export const COMANDOS_DO_SERVIDOR = {
  '/loc': 0, '/unstuck': 52, '/time': 77, '/partyinfo': 81, '/attacklist': 88, '/underattacklist': 89,
  '/warlist': 90, '/channeldelete': 93, '/channelleave': 96, '/channellist': 97, '/siegestatus': 99,
  '/clanpenalty': 100, '/olympiadstat': 109, '/graduatelist': 110,
};

// os que app/ui.js já trata
export const COMANDOS_DA_PAGINA = ['/sit', '/stand', '/walk', '/run', '/mount', '/dismount', '/mountdismount',
  '/socialhello', '/socialvictory', '/socialcharge', '/socialyes', '/socialno', '/socialbow', '/socialunaware',
  '/socialwaiting', '/sociallaugh', '/socialapplause', '/socialdance', '/socialsorrow'];

/** O comando em minúsculas, ou `null` se o chat não o conhece. */
export function comandoDeBarra(texto) {
  const c = String(texto).trim().toLowerCase();
  return Object.hasOwn(COMANDOS_DO_SERVIDOR, c) || COMANDOS_DA_PAGINA.includes(c) ? c : null;
}
