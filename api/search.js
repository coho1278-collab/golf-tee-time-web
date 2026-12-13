export default async function handler(req, res) {
  const q = (req.query.q || "").trim();
  const apiKey = process.env.KAKAO_REST_API_KEY;

  if (!apiKey) {
    return res.status(500).json({ ok: false, error: "서버에 KAKAO_REST_API_KEY 환경변수가 설정되지 않았습니다." });
  }
  if (!q) {
    return res.status(400).json({ ok: false, error: "검색어를 입력해 주세요." });
  }

  try {
    const url = `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(q)}&size=6`;
    const r = await fetch(url, {
      headers: { Authorization: `KakaoAK ${apiKey}` }
    });
    const data = await r.json();
    if (!r.ok) {
      return res.status(r.status).json({ ok: false, error: data.message || "카카오 검색 오류" });
    }
    const places = (data.documents || []).map((d) => ({
      name: d.place_name,
      address: d.road_address_name || d.address_name,
      lat: Number(d.y),
      lng: Number(d.x),
      maps_url: d.place_url
    }));
    return res.status(200).json({ ok: true, places });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message || "검색 중 오류가 발생했습니다." });
  }
}
