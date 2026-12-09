// Mesma "interface de banco" usada pelo assistente no Termux, agora em cima do Postgres do Supabase.
// Cada instância enxerga só os dados de um usuário do app ("Eu" ou "Esposa").
const iso = (d) => (d instanceof Date ? d.toISOString() : d ?? null);

// colunas com os nomes que handlers/summaries/scheduler esperam
const REM = `id, usuario, tipo as kind, grupo as group_key, titulo as title, descricao as description, valor as amount,
  notas as notes, categoria as category, avisar_em as remind_at, vencimento as due_at, status, notificado_em as notified_at`;

export function makeDb(sql, usuario) {
  const u = usuario;
  return {
    // ---- tarefas
    async addTask({ title, notes = null }) {
      const [r] = await sql`insert into bot_tarefas (usuario, titulo, notas) values (${u}, ${title}, ${notes}) returning id`;
      return Number(r.id);
    },
    async pendingTasks() {
      return sql`select id, titulo as title, notas as notes, status from bot_tarefas where usuario = ${u} and status = 'pending' order by id`;
    },
    async getTask(_user, id) {
      const [r] = await sql`select id, titulo as title, notas as notes, status from bot_tarefas where usuario = ${u} and id = ${id}`;
      return r;
    },
    async completeTask({ id }) {
      const r = await sql`update bot_tarefas set status = 'done', concluido_em = now() where usuario = ${u} and id = ${id} and status = 'pending'`;
      return r.count > 0;
    },

    // ---- lembretes
    async addReminder(r) {
      const [x] = await sql`insert into bot_lembretes (usuario, tipo, grupo, titulo, descricao, valor, notas, categoria, avisar_em, vencimento)
        values (${u}, ${r.kind ?? 'LEMBRETE'}, ${r.group_key ?? null}, ${r.title}, ${r.description ?? null}, ${r.amount ?? null},
                ${r.notes ?? null}, ${r.category ?? null}, ${iso(r.remind_at)}, ${iso(r.due_at)}) returning id`;
      return Number(x.id);
    },
    async addBoletoGroup(rows) {
      return sql.begin(async (tx) => {
        const ids = [];
        for (const r of rows) {
          const [x] = await tx`insert into bot_lembretes (usuario, tipo, grupo, titulo, descricao, valor, notas, categoria, avisar_em, vencimento)
            values (${u}, ${r.kind}, ${r.group_key}, ${r.title}, ${r.description ?? null}, ${r.amount ?? null},
                    ${r.notes ?? null}, ${r.category ?? null}, ${iso(r.remind_at)}, ${iso(r.due_at)}) returning id`;
          ids.push(Number(x.id));
        }
        return ids;
      });
    },
    async getReminder(_user, id) {
      const [r] = await sql`select ${sql.unsafe(REM)} from bot_lembretes where usuario = ${u} and id = ${id}`;
      return r;
    },
    async dueReminders(now) {
      return sql`select ${sql.unsafe(REM)} from bot_lembretes
        where usuario = ${u} and status = 'pending' and notificado_em is null and avisar_em <= ${iso(now)}
        order by avisar_em, id limit 30`;
    },
    async markNotified(id, now) {
      await sql`update bot_lembretes set notificado_em = ${iso(now)} where id = ${id}`;
    },
    async pendingReminders(_user, from = null, to = null) {
      return sql`select ${sql.unsafe(REM)} from bot_lembretes
        where usuario = ${u} and tipo = 'LEMBRETE' and status = 'pending'
          and (${iso(from)}::timestamptz is null or avisar_em >= ${iso(from)}::timestamptz)
          and (${iso(to)}::timestamptz is null or avisar_em < ${iso(to)}::timestamptz)
        order by avisar_em, id`;
    },
    async completeReminder({ id }) {
      const r = await sql`update bot_lembretes set status = 'done', concluido_em = now() where usuario = ${u} and id = ${id} and status = 'pending'`;
      return r.count > 0;
    },

    // ---- boletos (aviso prévio + vencimento agrupados)
    async pendingBoletos(_user, from = null, to = null) {
      return sql`select grupo as group_key,
          max(id) filter (where tipo = 'BOLETO_VENCIMENTO') as code_id, min(id) as any_id,
          max(descricao) as description, max(valor) as amount, max(vencimento) as due_at,
          max(notas) as notes, max(categoria) as category
        from bot_lembretes
        where usuario = ${u} and tipo in ('BOLETO_AVISO','BOLETO_VENCIMENTO') and status = 'pending'
        group by grupo
        having (${iso(from)}::timestamptz is null or max(vencimento) >= ${iso(from)}::timestamptz)
           and (${iso(to)}::timestamptz is null or max(vencimento) < ${iso(to)}::timestamptz)
        order by max(vencimento), min(id)`;
    },
    async paidBoletos(_user, from, to) {
      return sql`select grupo as group_key,
          max(id) filter (where tipo = 'BOLETO_VENCIMENTO') as code_id,
          max(descricao) as description, max(valor) as amount, max(vencimento) as due_at, max(concluido_em) as completed_at
        from bot_lembretes
        where usuario = ${u} and tipo in ('BOLETO_AVISO','BOLETO_VENCIMENTO') and status = 'done'
        group by grupo
        having max(concluido_em) >= ${iso(from)} and max(concluido_em) < ${iso(to)}
        order by max(concluido_em), min(id)`;
    },
    async boletoByGroup(_user, key) {
      const [r] = await sql`select grupo as group_key, max(descricao) as description, max(valor) as amount,
          max(vencimento) as due_at, max(categoria) as category,
          case when bool_and(status = 'done') then 'done' else 'pending' end as status
        from bot_lembretes where usuario = ${u} and grupo = ${key} group by grupo`;
      return r;
    },
    async completeBoletoGroup({ group_key }) {
      const r = await sql`update bot_lembretes set status = 'done', concluido_em = now()
        where usuario = ${u} and grupo = ${group_key} and status = 'pending'`;
      return r.count;
    },
    async findDuplicateBoleto({ due_at, amount, description }) {
      const [r] = await sql`select grupo from bot_lembretes
        where usuario = ${u} and tipo = 'BOLETO_VENCIMENTO' and status = 'pending'
          and vencimento = ${iso(due_at)} and coalesce(valor, -1) = coalesce(${amount ?? null}::float8, -1)
          and lower(descricao) = lower(${description}) limit 1`;
      return r;
    },

    // ---- controle
    async jobRan(job, key) {
      const [r] = await sql`select 1 from bot_jobs where job = ${job} and chave = ${u + ':' + key}`;
      return !!r;
    },
    async logJob(job, key) {
      await sql`insert into bot_jobs (job, chave) values (${job}, ${u + ':' + key}) on conflict do nothing`;
    },
    async pruneProcessed(olderThan) {
      await sql`delete from bot_mensagens where em < ${iso(olderThan)}`;
    },
    async kvGet(k) {
      const [r] = await sql`select v from bot_kv where k = ${u + ':' + k}`;
      return r?.v ?? null;
    },
    async kvSet(k, v) {
      await sql`insert into bot_kv (k, v) values (${u + ':' + k}, ${v}) on conflict (k) do update set v = excluded.v`;
    },
  };
}

/** true se a mensagem do WhatsApp é nova (e já a marca como processada). */
export async function markProcessed(sql, id) {
  const r = await sql`insert into bot_mensagens (id) values (${id}) on conflict do nothing`;
  return r.count > 0;
}

/** Usuários do app com telefone cadastrado. */
export async function listUsers(sql) {
  return sql`select id, nome, telefone, wa_id from usuarios where coalesce(telefone, '') <> '' order by id desc`;
}
