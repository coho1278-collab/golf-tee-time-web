export default async function handler(req, res) {
  const mode = (req.query.mode || "").trim();
  const apiKey = process.env.KAKAO_REST_API_KEY;

  if (!apiKey) {
    return res.status(500).json({ ok: false, error: "서버에 KAKAO_REST_API_KEY 환경변수가 설정되지 않았습니다." });
  }

  if (mode === "nearby_food") {
    const courseName = (req.query.name || "").trim();
    const address = (req.query.address || "").trim();
    let lat = Number(req.query.lat || 0);
    let lng = Number(req.query.lng || 0);

    try {
      const headers = { Authorization: `KakaoAK ${apiKey}` };
      if (!lat || !lng) {
        const lookup = address || courseName;
        if (!lookup) {
          return res.status(400).json({ ok: false, error: "골프장 위치 정보가 필요합니다." });
        }
        let r = await fetch(
          `https://dapi.kakao.com/v2/local/search/address.json?query=${encodeURIComponent(lookup)}&size=1`,
          { headers }
        );
        let d = await r.json();
        if (r.ok && d.documents && d.documents.length > 0) {
          lat = Number(d.documents[0].y);
          lng = Number(d.documents[0].x);
        } else {
          r = await fetch(
            `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(courseName || lookup)}&size=1`,
            { headers }
          );
          d = await r.json();
          if (r.ok && d.documents && d.documents.length > 0) {
            lat = Number(d.documents[0].y);
            lng = Number(d.documents[0].x);
          }
        }
      }

      if (!lat || !lng) {
        return res.status(200).json({ ok: true, places: [] });
      }

      const radius = 15000; // 반경 약 20분 거리 (15km)
      const kwUrl = `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent("맛집")}&category_group_code=FD6&x=${lng}&y=${lat}&radius=${radius}&sort=accuracy&size=10`;
      const kr = await fetch(kwUrl, { headers });
      const kd = await kr.json();
      let docs = (kr.ok && kd.documents) ? kd.documents : [];

      if (docs.length < 3) {
        const catUrl = `https://dapi.kakao.com/v2/local/search/category.json?category_group_code=FD6&x=${lng}&y=${lat}&radius=${radius}&sort=accuracy&size=10`;
        const cr = await fetch(catUrl, { headers });
        const cd = await cr.json();
        if (cr.ok && cd.documents) {
          const seenIds = new Set(docs.map((x) => x.id));
          for (const item of cd.documents) {
            if (!seenIds.has(item.id)) docs.push(item);
          }
        }
      }

      const cleanCourse = courseName.replace(/(CC|GC|골프클럽|컨트리클럽|퍼블릭|리조트)/gi, "").trim();
      const filtered = [];
      for (const d of docs) {
        const pname = d.place_name || "";
        if (
          pname.includes("클럽하우스") ||
          pname.includes("그늘집") ||
          pname.includes("스타트하우스") ||
          (cleanCourse && pname.includes(cleanCourse))
        ) {
          continue;
        }
        const distM = Number(d.distance || 0);
        const distKm = Math.round((distM / 1000) * 10) / 10;
        const estMin = Math.max(2, Math.round((distKm / 45) * 60) + 2);
        const catParts = (d.category_name || "").split(">").map((s) => s.trim()).filter(Boolean);
        const shortCat = catParts.length > 1 ? catParts[catParts.length - 1] : (catParts[0] || "음식점");
        filtered.push({
          name: pname,
          category: shortCat,
          address: d.road_address_name || d.address_name,
          distance_km: distKm,
          est_minutes: estMin,
          lat: Number(d.y),
          lng: Number(d.x),
          maps_url: d.place_url
        });
        if (filtered.length >= 3) break;
      }

      return res.status(200).json({ ok: true, places: filtered });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message || "주변 맛집 조회 중 오류" });
    }
  }

  const q = (req.query.q || "").trim();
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
