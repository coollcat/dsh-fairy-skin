---
name: fairy-map-tencent
description: "腾讯位置服务 WebService 细节：路线规划（驾车/步行/骑行/公交/货车/新能源）、距离矩阵、等时圈、未来 ETA、地理编码与智能地址解析、地点搜索与输入提示、行政区划、路况、坐标转换、WMTS 瓦片；含腾讯特有坑（lat,lng 顺序、路线级 polyline 与 polyline_idx、分段无用时、121/190/301 状态码）。只有需要动腾讯接口时加载。"
---

# 腾讯位置服务 WebService（按需）

Base：`https://apis.map.qq.com/`，请求带 `key`。成功判据 `status === 0`（不是 HTTP 码）。
坐标系 **GCJ-02**，与高德底图一致。

## 三个必须记住的差异

1. **坐标顺序是 `lat,lng`**（高德是 `lng,lat`）。转换只放在请求边界，内部一律 `lng,lat`。
2. **折线在路线级**：`result.routes[0].polyline` 是 `[lat,lng,dlat,dlng,…]` 压缩数组；
   首对可能是度、也可能是 1e-6 度，按数值量级判断。每段 `steps[].polyline_idx` 是这条
   路线折线的**下标区间**，段自身没有 `polyline`。
3. **分段没有 `duration`**：只有路线级 `duration`（单位分钟）。分段用时只能按里程占比摊分，
   并在正文标「估算」。

## 常用端点

| 用途 | 端点 | 关键参数 |
| --- | --- | --- |
| 路线 | `ws/direction/v1/{driving,walking,bicycling,transit}` | `from`/`to`=`lat,lng`；`policy`、`waypoints` |
| 新能源/货车 | `ws/direction/v1/{newenergy,truck}` | 车型参数 |
| 距离矩阵 | `ws/distance/v1/matrix` | 一对多/多对多批量耗时，省调用 |
| 等时等距圈 | `ws/travel_range` | 「30 分钟能到哪」这类问题 |
| 未来 ETA / 未来路线 | 见 `future_eta` / `webServiceRoute` | 按出发时间给到达时间 |
| 地理编码 | `ws/geocoder/v1/` | `address`；逆解析传 `location=lat,lng` |
| 智能地址解析/纠错 | `address_service/*` | 脏地址先纠正再算路 |
| 地点搜索 | `ws/place/v1/search` | `keyword`、`boundary=region(城市,0)` |
| 输入提示 | `ws/place/v1/suggestion` | 消歧与自动补全 |
| 行政区划 | `ws/district/v1/{list,search,children,getbyadcode}` | 判断跨城、消歧 |
| 坐标转换 | `ws/coord/v1/translate` | WGS84 ↔ GCJ-02 ↔ BD-09 |
| 路况 | 城市路况/堵点/交通事件/道路封闭 | 需在控制台开通 |
| 瓦片 | WMTS 栅格瓦片 | 自建底图选项 |
| IP 定位 | `ws/location/v1/ip` | 独立额度，常被忽略 |

## 状态码（判据，比 HTTP 更有意义）

- `0` 成功。
- `121` 「此 key 每日调用量已达到上限」：**额度问题，不是 key 坏**；不进调用流水，
  控制台「调用记录」看不到，要看「配额」页的已用量。
- `120` QPS/并发超限；`110/111/112/113/199` key 或签名问题；`190` 无效的 key；`301` 缺少 key。
- 判别技巧：随便编一把 key 打同一接口——返回 `190` 说明格式校验生效，你手上那把返回 `121`
  就是真的额度满；若某接口（如 IP 定位）能通，说明 key 归属正常，只是那组服务配额没了。

## 配额（2025-11-13 官方表，个人开发者档）

额度是**一个账号下全部 key 共同分配**，所以「别的项目把额度用完了」也会让你这把 121。

| 服务 | 个人/日 | 个人并发 | 备注 |
| --- | --- | --- | --- |
| 地址/逆地址解析 | 6,000 | 5 | |
| 路线规划（驾/步/骑/公交/电动车） | 6,000 | 5 | |
| 距离矩阵 | 6,000 对 | **5 对/秒** | 按“计算对数”计费与限并发，不是按请求数 |
| 行政区划 / 关键词提示 | 6,000 | 5 | |
| 地点搜索 / POI 详情 / 周边推荐 | **200** | 5 | 个人档极低，POI 应走高德 |
| 多边形地点搜索 | **0** | 0 | 个人不可用 |
| 天气 / IP 定位 / 静态图 / 坐标转换 | 6,000 | 5 | |
| 智能硬件定位 | 0 | 0 | 个人不可用 |

**不在配额表里 = 不是标准 WebService**：等时圈 `travel_range`、未来 ETA、沿途搜索 `alongby`、
动态交通、WMTS 瓦片都要走商务/单独开通，代码里会报「未授权」而不是「额度用尽」。

## 本引擎里的现状

`lib/map-engine/clients/tencent.js` 已实现 geocode / reverseGeocode / route（四方式）/ matrix /
travelRange / district，含压缩折线解码、时长单位启发式归一、额度错误分类。

- matrix：`ws/distance/v1/matrix`，`status: 4` 表示吸附不到道路、distance 退化为直线距离，
  返回里用 `straightLine` 标出来。
- travelRange：POST `ws/travel_range/v2/`，未开通返回 `113 此功能未被授权`（高级付费服务）。
- district：`ws/district/v1/search`。

**尚未移植**：POI 搜索 / POI 详情 / 周边推荐（个人档每天只 200 次，POI 走髙德更划算）、
polygon 搜索（个人 0 额度）、电动车路线 ebicycling、行政区划 list/getchildren、
天气、IP 定位、静态图、future_eta、alongby、动态交通、WMTS（后四项需商务开通）。
坐标转换不调腾讯接口，用本地 `coord.js`。
