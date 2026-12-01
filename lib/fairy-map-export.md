---
name: fairy-map-export
description: "地图跳转链接规范：高德 URI（navigation / marker / 多段）与腾讯 URI（routeplan / marker，需 referer=key）、参数与坑、以及本宿主的 /fairy-skin/map-export 代理。只有需要生成或排查「高德 · 某某地点」这类跳转链接时加载。"
---

# 一键跳转（按需）

原则：链接指向**用户真正会去的那个点**（停车场、进站口、码头、餐厅），不是泛泛的「导航」。
一条路线给 1–3 个，不要每个点都挂。文字写「地图名 · 地点名」。

## 高德 URI（无需 key，可直接在围栏里写 href）

- 导航：`https://uri.amap.com/navigation?from=<lng,lat,名称>&to=<lng,lat,名称>&mode=<car|bus|walk|ride>&policy=1&src=fairy-skin&coordinate=gaode&callnative=1`
- 定位：`https://uri.amap.com/marker?position=<lng,lat>&name=<地点名>&src=fairy-skin&coordinate=gaode&callnative=1`
- 名称必须 percent-encode；坐标是 GCJ-02；`callnative=1` 才会优先唤起 App。

## 腾讯 URI（需要 referer=key，不要在围栏里写死）

- 路线：`https://apis.map.qq.com/uri/v1/routeplan?type=<drive|walk|bus|bike>&from=<名称>&fromcoord=<lat,lng>&to=<名称>&tocoord=<lat,lng>&referer=<key>&policy=0`
- 单个点：`https://apis.map.qq.com/uri/v1/marker?marker=coord:<lat,lng>;title:<名称>;addr:<地址>&referer=<key>`
- `referer` 是 key 本身，所以腾讯链接**只能由宿主生成**：浏览器拿不到 key。

## 本宿主的做法

`GET /fairy-skin/map-export?provider=<amap|tencent>&mode=<car|walk|bus|ride>&flng=&flat=&fname=&tlng=&tlat=&tname=`
返回 `{provider, url}`：高德直接拼，腾讯用服务端存的 key 作 referer；没配腾讯 key 返回 503。

因此模型侧只需要：在 `map` 后面写高德 `link`（写具体地点），宿主会把同围栏里的
高德/腾讯链接收进地图卡控件行；腾讯链接需要时让用户点卡片上的按钮，不要自己编。

## 校验

- 坐标是不是真实查到的那一对（不要用地点名的「大概位置」）。
- 名称是否 encode、`callnative=1` 是否带上。
- 多段行程：给关键分段各自的链接，别拼成一个跨城 URI。
