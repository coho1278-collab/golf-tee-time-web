async function geocode(query, apiKey) {
  const headers = { Authorization: `KakaoAK ${apiKey}` };

  // 1) Try address search first
  let r = await fetch(
    `https://dapi.kakao.com/v2/local/search/address.json?query=${encodeURIComponent(query)}&size=1`,
    { headers }
  );
  let d = await r.json();
  if (r.ok && d.documents && d.documents.length > 0) {
    const doc = d.documents[0];
    return { x: Number(doc.x), y: Number(doc.y), name: query };
  }

  // 2) Fallback to keyword search
  r = await fetch(
    `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(query)}&size=1`,
    { headers }
  );
  d = await r.json();
  if (r.ok && d.documents && d.documents.length > 0) {
    const doc = d.documents[0];
    return { x: Number(doc.x), y: Number(doc.y), name: doc.place_name || query };
  }

  throw new Error(`위치를 찾을 수 없습니다: ${query}`);
}

async function getDriving(originCoord, destCoord, departDateObj, apiKey) {
  const headers = { Authorization: `KakaoAK ${apiKey}` };
  const originStr = `${originCoord.x},${originCoord.y}`;
  const destStr = `${destCoord.x},${destCoord.y}`;

  // Try future directions if departure time is in the future
  const now = new Date();
  if (departDateObj && departDateObj.getTime() > now.getTime() + 10 * 60 * 1000) {
    const kp = kstParts(departDateObj);
    const depParam = `${kp.year}${kp.month}${kp.day}${kp.hour}${kp.minute}`;

    try {
      const fUrl = `https://apis-navi.kakaomobility.com/v1/future/directions?origin=${originStr}&destination=${destStr}&departure_time=${depParam}&priority=RECOMMEND`;
      const fr = await fetch(fUrl, { headers });
      const fd = await fr.json();
      if (fr.ok && fd.routes && fd.routes[0] && fd.routes[0].result_code === 0) {
        const sum = fd.routes[0].summary;
        return {
          durationMinutes: Math.max(1, Math.round(sum.duration / 60)),
          distanceKm: Math.round((sum.distance / 1000) * 10) / 10,
          source: "카카오내비 미래예측"
        };
      }
    } catch (_) {}
  }

  const url = `https://apis-navi.kakaomobility.com/v1/directions?origin=${originStr}&destination=${destStr}&priority=RECOMMEND&summary=true`;
  const r = await fetch(url, { headers });
  const d = await r.json();
  if (!r.ok || !d.routes || !d.routes[0] || d.routes[0].result_code !== 0) {
    const msg = (d.routes && d.routes[0] && d.routes[0].result_msg) || d.msg || "경로 탐색 실패";
    throw new Error(msg);
  }
  const sum = d.routes[0].summary;
  return {
    durationMinutes: Math.max(1, Math.round(sum.duration / 60)),
    distanceKm: Math.round((sum.distance / 1000) * 10) / 10,
    source: "카카오내비"
  };
}

// 서버(UTC)에서도 한국 시간 기준으로 표시/전송하기 위한 KST 부품 추출
function kstParts(dateObj) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(dateObj);
  const get = (t) => parts.find((p) => p.type === t)?.value || "00";
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute")
  };
}

function fmtHM(dateObj) {
  const p = kstParts(dateObj);
  return `${p.hour}:${p.minute}`;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const apiKey = process.env.KAKAO_REST_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ ok: false, error: "서버에 KAKAO_REST_API_KEY 환경변수가 설정되지 않았습니다." });
  }

  const body = req.body || {};
  const origin = (body.origin || "").trim();
  const originLabel = (body.originLabel || "출발지").trim();
  const dest = (body.destination || "").trim();
  const destName = (body.destinationName || dest).trim();
  const dateStr = (body.date || "").trim();
  const teeTimeStr = (body.teeTime || "").trim();
  const checkinMin = body.checkinMinutes !== undefined && body.checkinMinutes !== null ? Number(body.checkinMinutes) : 20;
  const breakfastMin = body.breakfastMinutes !== undefined && body.breakfastMinutes !== null ? Number(body.breakfastMinutes) : 0;
  const prepMin = body.prepMinutes !== undefined && body.prepMinutes !== null ? Number(body.prepMinutes) : 30;
  const waypoints = (body.waypoints || []).filter((w) => (w.address || "").trim());

  if (!origin || !dest || !dateStr || !teeTimeStr) {
    return res.status(400).json({ ok: false, error: "출발지, 골프장, 날짜, 티오프 시각을 모두 입력해 주세요." });
  }

  const teeDt = new Date(`${dateStr}T${teeTimeStr}:00+09:00`);
  if (Number.isNaN(teeDt.getTime())) {
    return res.status(400).json({ ok: false, error: "날짜 또는 시간 형식이 올바르지 않습니다." });
  }

  const courseArriveDt = new Date(teeDt.getTime() - (checkinMin + breakfastMin) * 60000);

  const points = [{ address: origin, label: originLabel, stopMinutes: 0 }];
  waypoints.forEach((w, idx) => {
    points.push({
      address: w.address.trim(),
      label: (w.label || `경유지 ${idx + 1}`).trim(),
      stopMinutes: Number(w.stopMinutes || 5)
    });
  });
  points.push({ address: dest, label: destName, stopMinutes: 0 });

  try {
    const coords = [];
    for (const p of points) {
      coords.push(await geocode(p.address, apiKey));
    }

    const legs = [];
    let currentArrive = new Date(courseArriveDt.getTime());
    let homeDepartDt = null;
    for (let i = points.length - 1; i > 0; i--) {
      const pFrom = points[i - 1];
      const pTo = points[i];
      // Estimate departure first with ~45m offset, then refine with future directions
      const estDepart = new Date(currentArrive.getTime() - 45 * 60000);
      const info = await getDriving(coords[i - 1], coords[i], estDepart, apiKey);
      const departDt = new Date(currentArrive.getTime() - info.durationMinutes * 60000);
      legs.unshift({
        fromLabel: pFrom.label,
        toLabel: pTo.label,
        departTime: fmtHM(departDt),
        arriveTime: fmtHM(currentArrive),
        durationMinutes: info.durationMinutes,
        distanceKm: info.distanceKm,
        source: info.source
      });
      if (i === 1) homeDepartDt = departDt;
      currentArrive = new Date(departDt.getTime() - pFrom.stopMinutes * 60000);
    }

    if (!homeDepartDt) homeDepartDt = new Date(courseArriveDt.getTime());
    const wakeDt = new Date(homeDepartDt.getTime() - prepMin * 60000);
    const totalDriveMin = legs.reduce((s, l) => s + l.durationMinutes, 0);
    const totalDistKm = Math.round(legs.reduce((s, l) => s + l.distanceKm, 0) * 10) / 10;

    const timeline = [
      {
        time: fmtHM(wakeDt),
        title: "기상 및 준비",
        detail: `집 출발 ${prepMin}분 전`,
        kind: "wake"
      }
    ];
    legs.forEach((leg, idx) => {
      timeline.push({
        time: leg.departTime,
        title: `${leg.fromLabel} 출발`,
        detail: `${leg.toLabel}까지 약 ${leg.durationMinutes}분 (${leg.distanceKm}km · ${leg.source})`,
        kind: "depart"
      });
      if (idx < legs.length - 1) {
        const stopM = points[idx + 1].stopMinutes;
        timeline.push({
          time: leg.arriveTime,
          title: leg.toLabel,
          detail: `픽업/정차 약 ${stopM}분`,
          kind: "pickup"
        });
      }
    });

    const breakfastLabel =
      breakfastMin === 50
        ? "클럽하우스 식사 50분"
        : breakfastMin === 70
        ? "외부식사 70분"
        : `식사 ${breakfastMin}분`;

    timeline.push({
      time: fmtHM(courseArriveDt),
      title: breakfastMin === 70 ? `${destName} 인근 식당 도착` : `${destName} 도착`,
      detail:
        breakfastMin > 0
          ? `${breakfastLabel} + 체크인·환복 ${checkinMin}분 여유`
          : `티오프 ${checkinMin}분 전 도착 (백드롭·환복)`,
      kind: "arrive"
    });
    timeline.push({
      time: fmtHM(teeDt),
      title: "티오프",
      detail: destName,
      kind: "tee"
    });

    const shareLines = [`[${dateStr} ${destName} 라운딩 일정 (티오프 ${fmtHM(teeDt)})]`];
    legs.forEach((leg, idx) => {
      if (idx === 0) shareLines.push(`• ${leg.departTime} ${leg.fromLabel} 출발`);
      if (idx < legs.length - 1) shareLines.push(`• ${leg.arriveTime} ${leg.toLabel}`);
    });
    shareLines.push(`• ${fmtHM(courseArriveDt)} 골프장 도착`);
    shareLines.push(`• ${fmtHM(teeDt)} 티오프`);

    return res.status(200).json({
      ok: true,
      summary: {
        wakeTime: fmtHM(wakeDt),
        departTime: fmtHM(homeDepartDt),
        arriveTime: fmtHM(courseArriveDt),
        teeTime: fmtHM(teeDt),
        totalDriveMinutes: totalDriveMin,
        totalDistanceKm: totalDistKm,
        source: legs[0]?.source || "카카오내비"
      },
      legs,
      timeline,
      shareText: shareLines.join("\n"),
      kakaoMapUrl: `https://map.kakao.com/link/search/${encodeURIComponent(destName)}`
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message || "계산 중 오류가 발생했습니다." });
  }
}
