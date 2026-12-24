// 三种天气：颜色、雨多大。曲子在 songs.js 里用 weather 选一种。
// 加一种天气要改四处：这里的颜色，scenery.js 里的山形，sound.js 里的雨声大小，theme.css 里面板的颜色。
// falling 是多少根雨丝、往哪边斜，ripples 是水面上几圈涟漪，birds 是有没有飞鸟
export const weathers = {
  // 清晨细雨：宣纸底，青绿的山
  dawn: {
    paper: '#f3eddf', sky: '#b9cccb', mist: '#f6f1e6',
    hills: ['#a9bdbb', '#86a3a4', '#648588', '#456b70'],
    water: ['#e4e8dc', '#a9c3ba'], shore: '#3d5a56', far: ['#6f9478', '#8aa56c'],
    leaves: [['#7fa66c', '#2f6350'], ['#a3b866', '#557f42'], ['#6aa083', '#24564f'], ['#b4bb66', '#64853f']],
    vein: '#e9f0cf', edge: '#1f4038',
    petal: ['#fffaf4', '#f3b3b6', '#d9607c'], heart: '#d9a63c',
    drop: ['#5c9cc4', '#14405f'], halo: '#fbf8ee', thread: '#2f566d', rain: '#5d7f8c',
    ink: '#22323a', seal: '#b0392b', koi: ['#e2582f', '#fdf3e6', '#2c2f33'], sun: null, lamp: null, flash: null,
    falling: { many: 60, wind: 0.02 }, ripples: 14, birds: true
  },
  // 黄昏烟雨：杏色的天，一轮淡红的落日
  dusk: {
    paper: '#f4dfc0', sky: '#e39f73', mist: '#f8e7cc',
    hills: ['#d2a68c', '#ae8883', '#826c79', '#5b5468'],
    water: ['#f1d2a8', '#b08f86'], shore: '#4b4050', far: ['#7f8a5c', '#a18f58'],
    leaves: [['#98a058', '#4a5b3c'], ['#c0a656', '#77663a'], ['#7f9a6d', '#38554b'], ['#c29a52', '#7d5a36']],
    vein: '#f6e5b4', edge: '#3a3230',
    petal: ['#fff6ea', '#f3a39a', '#cf4f64'], heart: '#e0a030',
    drop: ['#6f86b8', '#23305a'], halo: '#fdf0d8', thread: '#3d4468', rain: '#7f6d78',
    ink: '#3a2d36', seal: '#a8301f', koi: ['#d9482b', '#fff1dc', '#33262c'], sun: '#dd5a3c', lamp: '#ffd27a', flash: null,
    falling: { many: 100, wind: -0.07 }, ripples: 22, birds: true
  },
  // 夜里雷雨：靛青的夜，雨是亮的
  storm: {
    paper: '#1b2937', sky: '#0d1620', mist: '#40566a',
    hills: ['#36506a', '#2a4055', '#1f3142', '#142230'],
    water: ['#35505f', '#13202b'], shore: '#0f1a24', far: ['#2f5b56', '#3c6a55'],
    leaves: [['#5b9a80', '#1c4642'], ['#7aa873', '#2c5a45'], ['#4a8f92', '#183f4a'], ['#86ab78', '#33604a']],
    vein: '#d6f0d8', edge: '#0b1c22',
    petal: ['#fffafa', '#f5c0cb', '#d9779a'], heart: '#e8bf5a',
    drop: ['#ffffff', '#7fc4e6'], halo: '#0f1c28', thread: '#b9e2f4', rain: '#9cc2d6',
    ink: '#e8efec', seal: '#c5422d', koi: ['#e8693c', '#f7efe4', '#0e1418'], sun: null, lamp: '#ffc65c', flash: '#dff1ff',
    falling: { many: 230, wind: 0.2 }, ripples: 34, birds: false
  }
};
