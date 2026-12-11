/**
 * Opt-in 2-hour follow-up for Telegram "진입했어" signals.
 * No separate trigger: piggybacks on existing rich300WatchTick every 5 min, reports at most once per 2 hours.
 * OFF by default until owner explicitly configures RICH300_HOURLY_FOLLOW=on.
 * Reuses RICH300 sheet, existing tg: Script Properties namespace and guarded bot transport.
 * Public OKX/Bybit market data only; no exchange orders or account reads.
 */
function rich300FollowMode_() {
  var v = String(PropertiesService.getScriptProperties().getProperty('RICH300_HOURLY_FOLLOW') || '').trim().toLowerCase();
  return v === 'on' ? 'on' : v === 'preview' ? 'preview' : 'off';
}
function rich300FollowRun_(requested) {
  var want = requested || rich300FollowMode_();
  if (want === 'off') return { status: 'off' };
  var props = PropertiesService.getScriptProperties(), t0 = Date.now(), output, lock = LockService.getUserLock();
  if (lock && !lock.tryLock(500)) return { status: 'busy' };
  try {
    var tgEnv = rich300TgEnv_();
    var paired = RICH300_ENGINE.tgPairedUser(tgEnv);
    var live = want === 'on' && rich300WatchCanSend_() && !!paired;
    var mode = live ? 'on' : 'preview';
    var env = {
      now: function () { return Date.now(); },
      mode: function () { return mode; },
      storeEnv: tgEnv.storeEnv,
      kv: tgEnv.kv,
      market: rich300WatchMarket_,
      imageEnabled: String(props.getProperty('RICH300_FOLLOW_IMAGE') || '').trim().toLowerCase() === 'on',
      send: function (text, sid, image) {
        if (!paired) return { ok: false, code: 'not-paired' };
        return image ? rich300FollowPhoto_(tgEnv, paired.chatId, text, sid, image) : RICH300_ENGINE.tgSendFollow(tgEnv, paired.chatId, text, sid);
      }
    };
    output = RICH300_ENGINE.followTick(env);
    output.requested = want;
  } catch (err) {
    output = { status: 'exception', code: String(err && err.code || err && err.name || 'error').slice(0, 30) };
  } finally { if (lock) lock.releaseLock(); }
  if (want !== 'preview') {
    try {
      props.setProperty('follow:last', JSON.stringify({ at: t0, ms: Date.now() - t0, status: output.status, requested: want,
        mode: output.mode || null, active: output.active || 0, due: output.due || 0, scanned: output.scanned || 0,
        alerts: output.alerts || 0, sent: output.sent || 0,
        failed: output.failed || 0, stale: output.stale || 0, closed: output.closed || 0, code: output.code || null }));
    } catch (err) { /* never leak market or credentials to logs */ }
  }
  return output;
}
/** Preview is read-only: calculations only, with no writes and no Telegram sends. */
function rich300FollowPreview() { return rich300FollowRun_('preview'); }
function rich300FollowState_() {
  var props = PropertiesService.getScriptProperties(), raw = props.getProperty('RICH300_HOURLY_FOLLOW'), mode = rich300FollowMode_();
  var count = ScriptApp.getProjectTriggers().filter(function (x) { return x.getHandlerFunction() === 'rich300WatchTick'; }).length;
  var canSend = rich300WatchCanSend_(), last = null;
  try { last = JSON.parse(props.getProperty('follow:last') || 'null'); } catch (err) { last = null; }
  return { property: raw === null ? 'unset' : mode, mode: mode, triggerCount: count, canSend: canSend,
    effective: mode === 'off' || count !== 1 ? 'disabled' : (canSend ? 'active' : 'preview-only'), last: last };
}

// Render locally in Apps Script, using the existing confirmed candle data.
function rich300FollowPhoto_(tgEnv, chatId, text, sid, image) {
  var fallback = function () { return RICH300_ENGINE.tgSendFollow(tgEnv, chatId, text, sid); };
  var keyboard = RICH300_ENGINE.followKeyboard(sid);
  if (!keyboard) return { ok: false, code: 'bad-sid' };
  var caption = (tgEnv.msgPrefix || '') + image.caption, blob;
  if (caption.length > 1024) return fallback();
  try {
    var table = Charts.newDataTable().addColumn(Charts.ColumnType.STRING, 'KST');
    image.series.forEach(function (series) { table.addColumn(Charts.ColumnType.NUMBER, series.label); });
    image.labels.forEach(function (label, index) {
      table.addRow([label].concat(image.series.map(function (series) { return series.values[index]; })));
    });
    blob = Charts.newLineChart().setDataTable(table.build()).setDimensions(1080, 920)
      .setTitle(image.title).setLegendPosition(Charts.Position.BOTTOM)
      .setColors(image.series.map(function (series) { return series.color; }))
      .setOption('backgroundColor', '#111827')
      .setOption('titleTextStyle', { color: '#F9FAFB', fontSize: 27 })
      .setOption('legend.textStyle', { color: '#F9FAFB', fontSize: 16 })
      .setOption('hAxis.textStyle', { color: '#D1D5DB', fontSize: 13 })
      .setOption('vAxis.textStyle', { color: '#D1D5DB', fontSize: 16 })
      .setOption('chartArea', { left: 145, top: 100, width: '78%', height: '62%' })
      .setOption('lineWidth', 3).build().getAs('image/png').setName('rich300-position.png');
  } catch (err) { return fallback(); }
  // Single photo attempt: timeout/server uncertainty must not trigger a second
  // text message, which could duplicate an already-delivered report.
  var response;
  try { response = tgEnv.http.call('sendPhoto', { chat_id: chatId, photo: blob, caption: caption, reply_markup: keyboard }); }
  catch (err) { return { ok: false, code: 'photo-unknown' }; }
  if (response && response.status === 200 && response.body && response.body.ok === true) return { ok: true, format: 'photo' };
  if (response && [400, 413, 415].indexOf(response.status) >= 0 && response.body && response.body.ok === false) return fallback();
  return { ok: false, code: 'photo-unconfirmed' };
}
