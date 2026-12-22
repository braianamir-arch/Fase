# NIDO 1.4: tablas nuevas (aplicadas en Supabase el 22/12/2026)

- shared_expenses: gastos de la casa (quién pagó, monto, a medias o entero, saldos). RLS: solo la pareja.
- dishes + meals.dish_id: platos con ingredientes para el menú. RLS: solo la pareja.
- push_subs, aviso_ajustes, aviso_tarjetas: suscripción del celular, qué avisos quiere cada uno y
  tarjetas (solo nombre y día de vencimiento, nunca montos). RLS: cada uno lo suyo.
- aviso_cola, aviso_enviados, aviso_config: solo el servidor (sin políticas). aviso_config guarda las claves VAPID y el secreto del cron.
- Trigger avisar_compra en inventory: cuando alguien marca algo "se terminó", se anota para avisarle al otro.
- pg_cron: "nido-avisos-cola" cada 5 minutos y "nido-avisos-diario" a las 12:00 UTC (9:00 San Juan), que llaman a la función avisos.
- Función avisos (supabase/avisos/index.ts), verify_jwt apagado: valida el secreto del cron o la sesión del usuario.
- 22/12: aviso_ajustes.toques y aviso_cola.tipo; trigger avisar_toque en touches manda el toque al instante.
