# 💰 Minhas Finanças — Ezequias + Jaine

App de finanças da casa para duas pessoas. Cada um entra com o seu PIN, **os dois veem todos os lançamentos** e cada lançamento mostra **quem lançou**.

Site: https://ezequiaslucas6-rgb.github.io/Ezequias/web/

Os dados ficam em **PostgreSQL no Neon** (São Paulo) e o site é publicado pelo **GitHub Pages**. O assistente é o **Muse no WhatsApp**: ele lança gastos/receitas, avisa vencimentos, faz backup diário e manda o resumo do mês. Não há mais bot de Telegram.

```
Celular da Jaine ─┐                         ┌─ Neon Postgres
                  ├─ App (GitHub Pages/APK) ─┤  api() / api_contas()
Celular do Ezequias┘        ▲                └─ tabelas fechadas ao público
                            │ Neon Auth (JWT anônimo) + Data API (RPC)
Muse no WhatsApp ──────────┘ lança, lembra vencimentos, backup e resumo
```

## O que o app faz

- **Início:** sobra do mês, **saldo em conta** por conta (dinheiro real, separado da sobra do mês; toque numa conta para ajustar), renda do mês (base + receitas extras), gasto do mês, regra 50-30-20, categorias, gasto por dia, cartões/faturas e contas a pagar.
- **Lançamentos:** gastos à vista/Pix, compras no cartão (total ou por parcela, mês da 1ª parcela) e **receitas extras** (salário, extra, venda, reembolso).
- **Gastos fixos mensais:** aluguel, internet, assinaturas etc. entram automaticamente todo mês no dia escolhido (Ajustes → Gastos fixos, ou “Repetir todo mês” ao lançar).
- **Cartões:** limite, dono, **dia de vencimento da fatura**, fatura do mês e limite livre. O Muse avisa antes do vencimento.
- **Contas a pagar:** boletos com vencimento; marcar como paga lança o gasto uma única vez. O Muse avisa no WhatsApp.
- **Extrato:** busca e filtros por pessoa/categoria, com gastos e receitas.
- **Relatórios:** resumo do mês, semanas, comparação com o mês anterior, últimos 6 meses e maiores gastos.
- **Planilha:** exportação CSV (gastos, receitas e parcelas) em Relatórios ou Ajustes.
- **Ajustes:** renda base, metas 50-30-20, tema, gastos fixos e exportação.

## Banco de dados (Neon)

- Projeto `divine-pond-74000153`, branch `production`, banco `neondb`, região `aws-sa-east-1`.
- `web/config.js` guarda só URLs públicas do Neon Auth/Data API. **Nunca** coloque `DATABASE_URL`, senha ou chave secreta no site ou no repositório.
- As tabelas não são expostas: o navegador só chama `public.api(acao, token, dados)` e `public.api_contas(acao, token, dados)`, que exigem PIN/token de sessão internamente.
- PIN guardado como hash bcrypt; token de sessão como SHA-256, expira em 90 dias; 8 tentativas erradas bloqueiam por 15 minutos.

| Arquivo | O que é |
|---|---|
| `web/` | O app (PWA) publicado no GitHub Pages e usado no APK |
| `neon.ts` | Configuração Neon Auth + Data API |
| `neon/02-permissoes-data-api.sql` | Permissões mínimas da Data API |
| `neon/03-melhorias.sql` | Receitas, gastos fixos, vencimento de cartão e remoção do assistente antigo |
| `neon/08-saldo-contas.sql` | Saldo em conta por conta (`contas_saldo`, ação `saldo_salvar`) |
| `supabase/migrations/` | Histórico do schema original (antes da migração para o Neon) |
| `.github/workflows/` | `pages.yml` publica o site; `apk.yml` gera o APK |

## Backup, lembretes e resumo (Muse)

Fora do repositório, na máquina do Muse:

- `~/workspace/minhas-financas-ops/mf.mjs backup` — exporta todas as tabelas para `~/workspace/backups/minhas-financas/` (JSON gzip, permissão 600, mantém 30 dias). Roda todo dia de madrugada.
- `node mf.mjs lembretes` — contas a pagar vencendo/vencidas e faturas de cartão próximas. O Muse confere toda manhã e avisa no WhatsApp só quando há algo.
- `node mf.mjs resumo [YYYY-MM]` — resumo do mês (padrão: mês anterior). O Muse manda no dia 1º de cada mês.

A conexão usa o `.env.local` local (ignorado pelo Git). Nunca compartilhe esse arquivo nem os backups: eles contêm dados financeiros e hashes de PIN.

## Publicar

Push na branch padrão com alterações em `web/**` dispara o GitHub Pages. Para testar localmente:

```bash
npm run build   # copia web/ para dist/
npm run serve   # serve localmente
```

Sem URLs do Neon no `config.js`, a primeira tela oferece o modo demonstração com dados de exemplo.
