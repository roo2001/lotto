"""
GitHub Actions 및 로컬 공용 로또 6/45 전체 회차 자동 업데이트 스크립트
- 1차 소스 (최신 회차): 동행복권 신규 공식 JSON API (lt645/selectPstLt645Info.do) — 1등 수·당첨금·총판매액·수동당첨수 포함
- 2차 소스 (전체 이력 보충): smok95.github.io/lotto/results/all.json 및 개별 JSON
- 저장 형식: draws.json (1회차부터 최신 회차까지 중복 없이 압축 저장)
"""
import json
import math
import time
from datetime import datetime, timezone
from pathlib import Path
import requests

DHLOTTERY_NEW_URL = "https://www.dhlottery.co.kr/lt645/selectPstLt645Info.do"
SMOK_ALL_URL = "https://smok95.github.io/lotto/results/all.json"
SMOK_ONE_URL = "https://smok95.github.io/lotto/results/{drw_no}.json"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Referer": "https://www.dhlottery.co.kr/lt645/result",
}


def estimate_latest():
    start = datetime(2002, 12, 7)
    return math.floor((datetime.now() - start).days / 7) + 1


def normalize_dhlottery_new(item):
    if not item or not item.get("ltEpsd"):
        return None
    try:
        nums = sorted(int(item[f"tm{i}WnNo"]) for i in range(1, 7))
        if len(nums) != 6 or any(n < 1 or n > 45 for n in nums):
            return None
        ymd = str(item.get("ltRflYmd", "")).strip()
        date_str = f"{ymd[:4]}-{ymd[4:6]}-{ymd[6:8]}" if len(ymd) == 8 and ymd.isdigit() else ymd[:10]
        rec = {
            "drwNo": int(item["ltEpsd"]),
            "date": date_str,
            "nums": nums,
            "bonus": int(item.get("bnsWnNo", 0)),
        }
        if item.get("rnk1WnNope") is not None:
            rec["w1"] = int(item["rnk1WnNope"])
        if item.get("rnk1WnAmt") is not None:
            rec["p1"] = int(item["rnk1WnAmt"])
        sales = item.get("wholEpsdSumNtslAmt") or item.get("rlvtEpsdSumNtslAmt")
        if sales:
            rec["sales"] = int(sales)
        if item.get("winType2") is not None:
            rec["m1"] = int(item["winType2"])
        return rec
    except Exception:
        return None


def normalize_smok(d):
    if not d or "draw_no" not in d or "numbers" not in d:
        return None
    nums = sorted(int(x) for x in d["numbers"])
    if len(nums) != 6:
        return None
    rec = {
        "drwNo": int(d["draw_no"]),
        "date": str(d.get("date", ""))[:10],
        "nums": nums,
        "bonus": int(d.get("bonus_no", 0)),
    }
    divs = d.get("divisions") or []
    if divs and isinstance(divs[0], dict):
        if divs[0].get("winners") is not None:
            rec["w1"] = int(divs[0]["winners"])
        if divs[0].get("prize") is not None:
            rec["p1"] = int(divs[0]["prize"])
    sales = d.get("total_sales_amount")
    if sales:
        rec["sales"] = int(sales)
    wc = d.get("winners_combination") or {}
    if isinstance(wc, dict) and wc.get("manual") is not None:
        rec["m1"] = int(wc["manual"])
    return rec


def fetch_smok_all():
    try:
        r = requests.get(SMOK_ALL_URL, headers=HEADERS, timeout=20)
        if r.status_code == 200:
            items = r.json()
            if isinstance(items, list) and len(items) > 1000:
                parsed = {}
                for item in items:
                    rec = normalize_smok(item)
                    if rec:
                        parsed[rec["drwNo"]] = rec
                return parsed
    except Exception as e:
        print(f"[WARN] smok95 all.json 조회 실패: {e}")
    return {}


def fetch_dhlottery_new(drw_no=None):
    """동행복권 신규 공식 JSON API 조회 (drw_no 생략 시 최신 회차 반환)"""
    try:
        params = {"srchLtEpsd": drw_no} if drw_no else {}
        r = requests.get(DHLOTTERY_NEW_URL, params=params, headers=HEADERS, timeout=12)
        if r.status_code == 200:
            payload = r.json()
            rows = (payload.get("data") or {}).get("list") or []
            if rows:
                return normalize_dhlottery_new(rows[0])
    except Exception as e:
        print(f"[WARN] 동행복권 신규 API 조회 실패({drw_no}): {e}")
    return None


def fetch_single_draw(drw_no):
    # 1차: 동행복권 신규 공식 JSON API
    rec = fetch_dhlottery_new(drw_no)
    if rec and rec["drwNo"] == drw_no:
        return rec

    # 2차: smok95 개별 JSON 폴백
    try:
        r = requests.get(SMOK_ONE_URL.format(drw_no=drw_no), headers=HEADERS, timeout=8)
        if r.status_code == 200:
            rec = normalize_smok(r.json())
            if rec:
                return rec
    except Exception:
        pass

    return None


def main():
    root = Path(__file__).resolve().parents[2]
    draws_path = root / "draws.json"
    if not draws_path.exists():
        draws_path = Path("draws.json")

    draws = {}
    if draws_path.exists():
        with open(draws_path, "r", encoding="utf-8") as f:
            old = json.load(f)
        for k, v in old.get("draws", {}).items():
            draws[int(k)] = v

    before_count = len(draws)
    before_max = max(draws.keys()) if draws else 0

    # 1단계: 로컬 이력이 비었거나 1000회 미만일 때만 smok95 전체 보충 (기존 보강 필드 보존)
    if before_count < 1000:
        bulk = fetch_smok_all()
        for k, v in bulk.items():
            draws.setdefault(k, v)
        if bulk:
            print(f"[OK] smok95 all.json 로드: {len(bulk)}개 회차")

    # 2단계: 동행복권 공식 API로 실제 최신 회차 확인
    latest_official = fetch_dhlottery_new(None)
    target_latest = max(
        estimate_latest(),
        latest_official["drwNo"] if latest_official else 0,
    )
    if latest_official and latest_official["drwNo"] not in draws:
        draws[latest_official["drwNo"]] = latest_official
        print(
            f"[OK] 동행복권 최신 {latest_official['drwNo']}회 ({latest_official['date']}): "
            f"{latest_official['nums']} + {latest_official['bonus']} "
            f"(1등 {latest_official.get('w1')}명, 수동 {latest_official.get('m1')}명)"
        )

    # 3단계: 누락된 중간~최신 회차 개별 보충
    cur_max = max(draws.keys()) if draws else 0
    extra_added = 0
    for drw_no in range(before_max + 1, target_latest + 1):
        if drw_no in draws:
            extra_added += 1
            continue
        rec = fetch_single_draw(drw_no)
        if rec:
            draws[drw_no] = rec
            extra_added += 1
            print(f"[OK] 개별 보충 {drw_no}회 ({rec['date']}): {rec['nums']} + {rec['bonus']}")
        else:
            print(f"[SKIP] {drw_no}회 아직 미공개 또는 조회 실패")
        time.sleep(0.3)

    if not draws:
        print("[ERROR] 수집된 데이터가 없습니다.")
        raise SystemExit(1)

    sorted_keys = sorted(draws.keys())
    ordered_draws = {str(k): draws[k] for k in sorted_keys}

    output = {
        "meta": {
            "lastUpdated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "totalDraws": len(sorted_keys),
            "fromDraw": sorted_keys[0],
            "latestDraw": sorted_keys[-1],
        },
        "draws": ordered_draws,
    }

    with open(draws_path, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, separators=(",", ":"))

    size_kb = draws_path.stat().st_size / 1024
    print(
        f"[DONE] 저장 완료: {sorted_keys[0]}~{sorted_keys[-1]}회 "
        f"(총 {len(sorted_keys)}개, 기존 {before_count}개/최신 {before_max}회 -> +{extra_added}개 반영, {size_kb:.1f} KB)"
    )


if __name__ == "__main__":
    main()
