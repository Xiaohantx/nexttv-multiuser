export const ItemTypes = {
  MOVIE: "movie",
  TV: "tv",
};

export const DEFAULT_VIDEO_SOURCES = [
  {
    id: "1",
    name: "电影天堂",
    key: "dytt",
    url: "https://caiji.dyttzyapi.com/api.php/provide/vod",
    enabled: true,
    type: "video",
  },
  {
    id: "2",
    name: "天涯资源",
    key: "tyzy",
    url: "https://ty.tyyszy5.com/api.php/provide/vod/",
    enabled: true,
    type: "video",
  },
  {
    id: "3",
    name: "如意云",
    key: "ryzy",
    url: "https://cj.rycjapi.com/api.php/provide/vod",
    enabled: true,
    type: "video",
  },
  {
    name: "魔都短剧",
    key: "mmdj",
    url: "https://www.mdzyapi.com/api.php/provide/vod/",
    description: "",
    id: "1792033479647",
    enabled: true,
  },
];

export const DEFAULT_DANMAKU_SOURCES = [
  {
    id: "dm_paejay",
    name: "公益弹幕源 1 (Paejay)",
    url: "https://paejay-danmu-api.hf.space/87654321",
    enabled: true,
    type: "danmaku",
  },
  {
    id: "dm_xiaosutang",
    name: "公益弹幕源 2 (Xiaosutang)",
    url: "https://xiaosutang-danmu-api.hf.space/87654321",
    enabled: true,
    type: "danmaku",
  },
  {
    id: "dm_handsome923",
    name: "公益弹幕源 3 (Handsome923)",
    url: "https://handsome923-danmu-api.hf.space/87654321",
    enabled: true,
    type: "danmaku",
  },
];
