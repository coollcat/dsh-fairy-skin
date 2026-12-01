---
name: fairy-map-util
description: "低频地图能力用法：fairy_map_util 的 matrix（批量比远近）、range（等时圈）、district（行政区划）、traffic（路况）、convert（坐标转换）、static（静态图）。只有真的要算一批距离、画可达圈、查行政区划/路况、转坐标系或出静态图时才加载；日常路线/地址/POI 不需要它。"
---

# fairy_map_util（低频能力）

一个工具六个 action。**没有对应需求就别调**——它存在的意义是让工具列表只剩四个，
不是让你每次多调一次。所有坐标都是 `lng,lat`（腾讯那套 `lat,lng` 在客户端内部转掉了）。

## matrix · 一次算一批距离

- 入参：`points`（起点，`a|b|c`）、`targets`（终点）、`mode` = driving / walking / bicycling / straight。
- 腾讯按「计算对数」计费与限并发：个人档 5 对/秒、单次上限 625 对；客户端已按对数配速。
- 返回里 `straightLine: true` 表示吸附不到道路、`distanceM` 是直线距离，**不能当路面距离用**。
- 高德只能一对多，多对多请确认有腾讯 Key。
- 典型用法：5 个酒店 → 1 个会场，按耗时排序选最省的那个。

## range · 等时/等距可达圈

- 腾讯专属，属高级付费服务；未开通返回 `113 此功能未被授权`，不是 key 问题。
- 给 `durationMin`（10–60）或 `distanceM`（50–30000）二选一，返回 GeoJSON 多边形环。
- 回答「住这里半小时能到哪」，比罗列 POI 更有说服力。

## district · 行政区划

- 用城市/区县名拿 adcode、中心点、下级列表；高德 `subdistrict` 0–3 可下钻。
- 用途：同名地消歧（人民广场在好几个城市）、判断是否跨城（跨城公交要 `cityd`）。

## traffic · 实时路况

- 高德 `traffic/status/rectangle`：矩形 `lng,lat;lng,lat`，跨度 ≤0.5 度，返回整体评价 + 各道路速度等级。
- 只用于「现在出发堵不堵」；拥堵数字别当历史规律用。

## convert · 坐标转换

- 纯本地算法，零配额：wgs84 / gcj02 / bd09 互转。
- 外部 GPX、OSM、第三方坐标落到高德/腾讯底图前必须转 GCJ-02，否则偏 300–500 米。

## static · 静态图

- 返回同源 URL：`/fairy-skin/map-static?provider=amap|tencent&center=...&zoom=...`。
- key 留在服务端；高德分支会带一个 A 标记点，腾讯分支暂不带标记（markers 语法未验证）。
- 适合分享卡片/截图，不要拿它替代可交互地图。

## 别做的事

- 不要用 matrix 替代单条路线（那条用 `fairy_map_route`，信息更全）。
- 不要为了「更准」把 `range` 当路况用；它是可达范围不是实时交通。
- 静态图 `/fairy-skin/map-static` 需要 `AMAP_API_KEY`（腾讯分支需要 `TENCENT_MAP_KEY`），缺 key 返回 503。
