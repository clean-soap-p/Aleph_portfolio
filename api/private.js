// 비공개 영역 자료 — 패스키로 들어온 본인 것만. 세션이 없으면 401, 남의 항목은 404.
//   GET  /api/private                          → 내 항목 목록
//   POST /api/private { action: get|save|delete, id?, title?, body? }
const pk = require('./_lib/pk');
const { UserError } = pk;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const u = await pk.requireUser(req); // 세션 확인이 모든 처리보다 먼저
    if (req.method === 'GET') {
      res.status(200).json({ ok: true, ...(await pk.call('pk_items_list', { _uid: u.id })) });
      return;
    }
    const b = pk.parseBody(req);
    const args = { _uid: u.id, id: typeof b.id === 'string' ? b.id : '' }; // 본문에 다른 사용자 값을 넣어도 _uid는 세션 기준
    if (b.action === 'get') { res.status(200).json({ ok: true, item: await pk.call('pk_item_get', args) }); return; }
    if (b.action === 'save') {
      res.status(200).json({ ok: true, item: await pk.call('pk_item_save', { ...args, title: String(b.title || ''), body: String(b.body || '') }) });
      return;
    }
    if (b.action === 'delete') { res.status(200).json({ ok: true, ...(await pk.call('pk_item_delete', args)) }); return; }
    throw new UserError('알 수 없는 요청입니다.', 404);
  } catch (e) {
    pk.sendError(res, e);
  }
};
