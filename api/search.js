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
        return res.status(200).json({ ok: true, groups: { meat: [], soup: [], raw: [] } });
      }

      const radius = 15000; // 반경 약 20분 거리 (15km)
      const cleanCourse = courseName.replace(/(CC|GC|골프클럽|컨트리클럽|퍼블릭|리조트)/gi, "").trim();

      async function fetchOpenHours(pid) {
        if (!pid) return "";
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 3500);
            const r = await fetch(`https://place-api.map.kakao.com/places/panel3/${pid}`, {
              headers: {
                "User-Agent": "Mozilla/5.0",
                Referer: `https://place.map.kakao.com/${pid}`
              },
              signal: controller.signal
            });
            clearTimeout(timer);
            if (!r.ok) {
              if (r.status === 404) return "";
              continue;
            }
            const d = await r.json();
            const oh = d.open_hours;
            if (!oh) return "";
            const periods = (oh.all && oh.all.periods) || [];
            if (periods.length > 0 && periods[0].days && periods[0].days.length > 0) {
              const desc = periods[0].days[0].on_days?.start_end_time_desc;
              if (desc) return desc;
            }
            const week = (oh.week_from_today && oh.week_from_today.week_periods) || [];
            if (week.length > 0 && week[0].days && week[0].days.length > 0) {
              const desc = week[0].days[0].on_days?.start_end_time_desc;
              if (desc) return desc;
            }
            return (oh.headline && (oh.headline.display_text_info || oh.headline.display_text)) || "";
          } catch {
            // retry once on abort or network error
          }
        }
        return "";
      }

      async function searchTheme(keywords, strictFilter) {
        let allDocs = [];
        for (const kw of keywords) {
          const url = `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(kw)}&category_group_code=FD6&x=${lng}&y=${lat}&radius=${radius}&sort=accuracy&size=8`;
          const r = await fetch(url, { headers });
          const d = await r.json();
          if (r.ok && d.documents) {
            allDocs = allDocs.concat(d.documents);
          }
          if (allDocs.length >= 10) break;
        }

        const seen = new Set();
        const picked = [];
        for (const doc of allDocs) {
          if (seen.has(doc.id)) continue;
          seen.add(doc.id);
          const pname = doc.place_name || "";
          const cname = doc.category_name || "";
          if (
            pname.includes("클럽하우스") ||
            pname.includes("그늘집") ||
            pname.includes("스타트하우스") ||
            (cleanCourse && pname.includes(cleanCourse))
          ) {
            continue;
          }
          if (strictFilter && !strictFilter(pname, cname)) {
            continue;
          }
          const distM = Number(doc.distance || 0);
          const distKm = Math.round((distM / 1000) * 10) / 10;
          const estMin = Math.max(2, Math.round((distKm / 45) * 60) + 2);
          const catParts = cname.split(">").map((s) => s.trim()).filter(Boolean);
          const shortCat = catParts.length > 1 ? catParts[catParts.length - 1] : (catParts[0] || "음식점");
          picked.push({
            id: doc.id,
            name: pname,
            category: shortCat,
            address: doc.road_address_name || doc.address_name,
            distance_km: distKm,
            est_minutes: estMin,
            lat: Number(doc.y),
            lng: Number(doc.x),
            maps_url: doc.place_url
          });
          if (picked.length >= 3) break;
        }

        await Promise.all(
          picked.map(async (p) => {
            p.open_hours = await fetchOpenHours(p.id);
          })
        );

        return picked;
      }

      const [meat, soup, raw] = await Promise.all([
        searchTheme(["고기집", "갈비", "삼겹살", "한우"], null),
        searchTheme(["국밥", "해장국", "설렁탕", "순대국"], null),
        searchTheme(
          ["횟집", "생선회", "참치회"],
          (pname, cname) => {
            const text = `${pname} ${cname}`;
            return /회|수산|해산물|일식|횟집|어시장|포구|참치/.test(text) && !/초밥|돈까스|라멘|우동/.test(cname);
          }
        )
      ]);

      return res.status(200).json({ ok: true, groups: { meat, soup, raw } });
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
