-- 0.7-T14: whether the timer runs and the time emails leave (D296, D297). Counts,
-- times and the test addresses' emails only: nothing about a real person.
select format('Time emails: %s sent, %s waiting', count(*) filter (where inviato_il is not null), count(*) filter (where inviato_il is null))
from public.avvisi_quadro;
select format('Test email about "%s": %s after %s attempt(s)', quadro,
  case when inviato_il is null then 'not sent yet' else 'accepted by Resend at ' || to_char(inviato_il, 'HH24:MI:SS') end, tentativi)
from public.avvisi_quadro where email like '%@resend.dev' and tipo = 'riserva';
select format('Timer run %s: %s', to_char(d.start_time, 'YYYY-MM-DD HH24:MI:SS'), d.status)
from cron.job_run_details d join cron.job j on j.jobid = d.jobid
where j.jobname = 'avvisi-quadri' order by d.start_time desc limit 3;
select format('Answer of the site at %s: %s', to_char(created, 'HH24:MI:SS'), coalesce(status_code::text, error_msg))
from net._http_response order by created desc limit 3;
