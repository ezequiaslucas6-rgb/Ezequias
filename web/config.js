/*
 * Conexão com o banco de dados (Neon; Supabase apenas como reserva).
 * A chave "publishable" pode ficar no site: as tabelas são fechadas e o app só
 * consegue chamar a função api(), que exige o PIN de cada pessoa.
 */
window.FINANCAS_CONFIG = {
  // Neon (preenchido após o deploy; URLs públicas, sem senha/chave secreta)
  neonDataApiUrl: 'https://ep-shy-cell-b6w8fi0c.apirest.c-2.sa-east-1.aws.neon.tech/neondb/rest/v1',
  neonAuthUrl: 'https://ep-shy-cell-b6w8fi0c.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth',
  supabaseUrl: 'https://eugdnwdhhzcqmdlszwzj.supabase.co',
  supabaseKey: 'sb_publishable_KmE1jTyvpedV99icj9G1Rg_JGSDTTpJ'
};
