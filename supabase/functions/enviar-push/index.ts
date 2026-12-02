// Edge Function: enviar-push
// Manda notificações para o celular de quem estiver inscrito (dono, mãos de obra e motorista).
// É chamada pelo próprio banco de dados (gatilhos) com o código secreto "codigo_push",
// já com a mensagem pronta e a lista de pessoas. Nunca leva valores em R$.
// Também atende o botão "Testar" (com o login da pessoa).
// Deploy com "Verify JWT" DESLIGADO (a proteção é feita aqui dentro).
// Secrets necessários: VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY.

import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-codigo-push",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resposta = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    webpush.setVapidDetails("mailto:contato@manhub.com.br", Deno.env.get("VAPID_PUBLIC_KEY")!, Deno.env.get("VAPID_PRIVATE_KEY")!);
    const body = await req.json().catch(() => ({}));

    let usuarios: string[] = [];
    let msg: { title: string; body: string; tag?: string; url?: string };

    if (body.teste) {
      // Botão "Testar": só a própria pessoa logada
      const token = (req.headers.get("authorization") ?? "").replace("Bearer ", "");
      const { data: quem } = await admin.auth.getUser(token);
      if (!quem?.user) return resposta({ erro: "Faça login novamente." }, 401);
      usuarios = [quem.user.id];
      msg = { title: "Notificação funcionando ✓", body: "Os avisos do sistema vão chegar aqui.", tag: "teste", url: body.url };
    } else {
      // Chamado pelo banco: confere o código secreto
      const { data: conf } = await admin.from("configuracoes").select("valor").eq("chave", "codigo_push").single();
      if (!conf || req.headers.get("x-codigo-push") !== conf.valor) return resposta({ erro: "não autorizado" }, 401);
      usuarios = Array.isArray(body.usuarios) ? body.usuarios : [];
      msg = { title: String(body.title ?? "BCRA"), body: String(body.body ?? ""), tag: body.tag ?? undefined, url: body.url ?? undefined };
    }

    if (!usuarios.length) return resposta({ ok: true, enviados: 0 });
    const { data: inscr } = await admin.from("push_inscricoes").select("*").in("usuario_id", usuarios);
    let enviados = 0;
    for (const i of inscr ?? []) {
      try {
        await webpush.sendNotification(
          { endpoint: i.endpoint, keys: { p256dh: i.p256dh, auth: i.auth } },
          JSON.stringify(msg),
          { TTL: 60 * 60 * 24 },
        );
        enviados++;
      } catch (e) {
        const cod = (e as { statusCode?: number }).statusCode;
        if (cod === 404 || cod === 410) await admin.from("push_inscricoes").delete().eq("id", i.id); // celular saiu
      }
    }
    return resposta({ ok: true, enviados });
  } catch (e) {
    return resposta({ erro: String((e as Error)?.message ?? e) }, 500);
  }
});
