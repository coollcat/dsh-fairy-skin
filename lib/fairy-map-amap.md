---
name: fairy-map-amap
description: "高德 Web 服务 API 细节：路径规划 v5/v3、地理/逆地理编码、POI 搜索、输入提示、行政区划、静态图、坐标转换、距离测量、错误码与限流。只有当 fairy-map 核心 skill 判定需要动高德接口、核对返回字段或排查 quota/INVALID_USER_KEY 时加载。"
---

# 高德 Web 服务（按需）

Base：`https://restapi.amap.com/`，所有请求带 `key`。成功判据是 `status === '1'`；
`status === '0'` 时看 `infocode`/`info`。坐标系 **GCJ-02**，与企鹅/高德底图一致，不需要转。

## 常用端点

| 用途 | 端点 | 关键参数 |
| --- | --- | --- |
| 路径规划 v5 | `v5/direction/{driving,walking,bicycling,transit}` | `origin/destination`=`lng,lat`；`show_fields=polyline,cost` 才回折线与费用 |
| 路径规划 v3 | `v3/direction/driving` | `extensions=all` 时每段 `steps[].polyline` 是 `;` 分隔的坐标串 |
| 地理编码 | `v3/geocode/geo` | `address`、`city`（同名地必须给 city，否则可能落到外省） |
| 逆地理 | `v3/geocode/regeo` | `location`、`radius`、`extensions=all` 取 `adcode` |
| POI 关键字 | `v3/place/text` | `keywords`、`city`、`types`、`citylimit` |
| POI 周边 | `v3/place/around` | `location`、`radius`(0–30000)、`types` |
| 输入提示 | `v3/assistant/inputtips` | `keywords`、`city`、`citylimit`（治错城最省成本） |
| 行政区划 | `v3/config/district` | `keywords`、`subdistrict`(0–3)、`extensions=all` 取边界 |
| 距离测量 | `v3/distance` | `origins`/`destination`，最多 100 组 |
| 坐标转换 | `v3/assistant/coordinate/convert` | `locations`（`lng,lat|…`）、`coordsys`=gps 等 |
| 静态图 | `v3/staticmap` | 给分享卡片缩略图用，别当交互地图 |
| IP 定位 | `v3/ip` | 不传 IP 则按请求来源 |

## 返回结构要点

- **折线在 `steps[].polyline`**（v3）或 `steps[].polyline`（v5，需 `show_fields=polyline`）；
  路线级没有整条折线，必须各段拼接后再去重。
- `distance` 单位米、`duration` 单位**秒**（v5 直接给 `cost.duration` 的秒数）。
- 公交额外给 `cost`、`transits`、`walking_distance`；跨城需 `cityd`。

## 错误码（判据）

- `10001/10003`、`INVALID_USER_KEY`、`USER_KEY_PLAT_NOMATCH`：key 无效或平台不匹配 →
  不要重试，提示换 key（Web 服务 key ≠ JS/Android key）。
- `10020/10021`、`QPS_HAS_EXCEEDED`：QPS 超限，退避重试 + 降 `maxQps`。
- `10022/10023`、`QUOTA_HAS_EXCEEDED`：当日配额用尽，换源或第二天。**这类不要报「key 坏了」。**

## 额度

个人与企业认证的日调用量与 QPS 不同；同一把 key 各服务共享总额度。
排查顺序：控制台「配额」看今日已用 → 再看应用是否绑错平台 → 最后才怀疑 key 失效。

## 本引擎里的现状

`lib/map-engine/clients/amap.js` 已实现 geocode / reverseGeocode / route(driving|walking|
bicycling|transit) / poiSearch / poiAround / district / distance / trafficStatus，带 TTL 缓存与 QPS 限速。

- district：`v3/config/district`，`extensions=all` 才回边界。
- distance：`v3/distance`，只能一对多（多对多请用腾讯 matrix）。
- trafficStatus：`v3/traffic/status/rectangle`，矩形跨度 ≤0.5 度。

**尚未移植**：inputtips（模型不需要）、staticmap（会把 key 暴露给浏览器，需服务端代理才能接）、
coordinate/convert（本地已实现，不必花配额）、grasproad 轨迹纠偏。
移植优先级见核心 skill 的「可移植功能」讨论记录。
