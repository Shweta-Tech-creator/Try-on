/**
 * Parametric 3D garment template generator fitted directly to the repository's
 * avatar_S.glb / avatar_L.glb cross-section coordinates (from blender/build_avatar.py),
 * plus runtime UV projection helpers for existing Tripo GLB garments.
 *
 * Coordinates are Three.js Y-up (front faces +Z, wearer's left is +X, right is -X).
 * Geometry buffers are built in pure JS typed arrays so geometry invariants can be
 * verified directly in Node.js unit tests without needing WebGL.
 */

// Exact base torso profile from blender/build_avatar.py converted to Three.js Y-up:
// (y, halfWidthX, halfDepthZ, centerZ, superellipseP)
const AVATAR_TORSO = [
  [0.770, 0.004, 0.004, -0.012, 2.4],
  [0.775, 0.060, 0.050, -0.012, 2.4],
  [0.795, 0.120, 0.090, -0.012, 2.4],
  [0.830, 0.184, 0.120, -0.016, 2.4],
  [0.900, 0.180, 0.124, -0.014, 2.4],
  [0.970, 0.166, 0.122,  0.000, 2.4],
  [1.020, 0.150, 0.114,  0.015, 2.4],
  [1.060, 0.140, 0.106,  0.024, 2.4],
  [1.120, 0.140, 0.108,  0.024, 2.4],
  [1.180, 0.148, 0.114,  0.022, 2.4],
  [1.250, 0.156, 0.118,  0.018, 2.4],
  [1.310, 0.160, 0.110,  0.008, 2.4],
  [1.360, 0.166, 0.096,  0.000, 2.4],
  [1.395, 0.160, 0.080, -0.004, 2.4],
  [1.420, 0.115, 0.066, -0.008, 2.4],
  [1.440, 0.070, 0.056, -0.012, 2.2],
  [1.455, 0.056, 0.052, -0.012, 2.0],
];

// Exact limb curves from blender/build_avatar.py in Three.js Y-up
const AVATAR_ARM_L = [
  { p: [0.153, 1.375, -0.013], rx: 0.058, rz: 0.064 },
  { p: [0.194, 1.330, -0.012], rx: 0.054, rz: 0.075 },
  { p: [0.214, 1.200, -0.026], rx: 0.047, rz: 0.062 },
  { p: [0.226, 1.100, -0.025], rx: 0.041, rz: 0.047 },
  { p: [0.245, 0.970, -0.020], rx: 0.036, rz: 0.040 },
  { p: [0.262, 0.850, -0.010], rx: 0.031, rz: 0.038 },
];

const AVATAR_LEG_L = [
  { p: [0.082, 0.900, -0.012], rx: 0.088, rz: 0.092 },
  { p: [0.098, 0.750, -0.020], rx: 0.094, rz: 0.100 },
  { p: [0.112, 0.650, -0.026], rx: 0.086, rz: 0.094 },
  { p: [0.112, 0.550, -0.036], rx: 0.078, rz: 0.082 },
  { p: [0.126, 0.450, -0.062], rx: 0.060, rz: 0.066 },
  { p: [0.138, 0.350, -0.078], rx: 0.064, rz: 0.068 },
  { p: [0.146, 0.220, -0.078], rx: 0.048, rz: 0.052 },
  { p: [0.150, 0.100, -0.075], rx: 0.036, rz: 0.044 },
];

function sgnPow(v, e) {
  return Math.sign(v) * Math.pow(Math.abs(v), e);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function sampleTorsoAt(y) {
  if (y <= AVATAR_TORSO[0][0]) {
    const [, w, d, cz, p] = AVATAR_TORSO[0];
    return { w, d, cz, p };
  }
  const last = AVATAR_TORSO[AVATAR_TORSO.length - 1];
  if (y >= last[0]) {
    return { w: last[1], d: last[2], cz: last[3], p: last[4] };
  }
  for (let i = 0; i < AVATAR_TORSO.length - 1; i++) {
    const a = AVATAR_TORSO[i];
    const b = AVATAR_TORSO[i + 1];
    if (y >= a[0] && y <= b[0]) {
      const t = (y - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return {
        w: lerp(a[1], b[1], t),
        d: lerp(a[2], b[2], t),
        cz: lerp(a[3], b[3], t),
        p: lerp(a[4], b[4], t),
      };
    }
  }
  return { w: last[1], d: last[2], cz: last[3], p: last[4] };
}

// Anatomical continuous T-shirt silhouette fitted over Female & Male torsos & collarbones
// so torso + shoulders form one unbroken surface (no narrow egg + bulbous shoulder-pad cap earlobes).
const TSHIRT_PROFILE = [
  [0.884, 0.190, 0.137, -0.016, 2.40],
  [0.950, 0.181, 0.133, -0.008, 2.38],
  [1.020, 0.168, 0.123,  0.006, 2.35],
  [1.090, 0.167, 0.121,  0.014, 2.40],
  [1.170, 0.175, 0.126,  0.014, 2.45],
  [1.245, 0.179, 0.132,  0.012, 2.55],
  [1.315, 0.183, 0.125,  0.003, 2.75],
  [1.358, 0.195, 0.114, -0.007, 2.85],
  [1.384, 0.208, 0.102, -0.010, 2.75],
  [1.406, 0.211, 0.090, -0.010, 2.55],
  [1.421, 0.190, 0.080, -0.011, 2.35],
  [1.435, 0.156, 0.072, -0.011, 2.20],
  [1.440, 0.085, 0.070, -0.011, 2.18],
  [1.446, 0.074, 0.066, -0.010, 2.15],
];

// Contoured feminine crewneck silhouette tailored directly to avatar_S / avatar_L
// with waist taper, bust drape, smooth shoulder tangent, and clean seam under the 3D collar.
const TSHIRT_FEMALE_PROFILE = [
  [0.900, 0.190, 0.137, -0.016, 2.40],
  [0.950, 0.180, 0.133, -0.008, 2.38],
  [1.020, 0.158, 0.121,  0.010, 2.35],
  [1.090, 0.146, 0.117,  0.018, 2.38],
  [1.170, 0.153, 0.126,  0.020, 2.42],
  [1.250, 0.168, 0.138,  0.020, 2.48],
  [1.315, 0.175, 0.123,  0.006, 2.65],
  [1.358, 0.191, 0.112, -0.006, 2.75],
  [1.384, 0.207, 0.104, -0.010, 2.75],
  [1.406, 0.209, 0.095, -0.010, 2.60],
  [1.421, 0.188, 0.080, -0.011, 2.35],
  [1.435, 0.152, 0.072, -0.011, 2.20],
  [1.440, 0.085, 0.069, -0.011, 2.18],
  [1.446, 0.074, 0.065, -0.010, 2.15],
];

function sampleProfileTable(table, y) {
  if (y <= table[0][0]) {
    const [, w, d, cz, p] = table[0];
    return { w, d, cz, p };
  }
  const last = table[table.length - 1];
  if (y >= last[0]) {
    return { w: last[1], d: last[2], cz: last[3], p: last[4] };
  }
  for (let i = 0; i < table.length - 1; i++) {
    const a = table[i];
    const b = table[i + 1];
    if (y >= a[0] && y <= b[0]) {
      const f = (y - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return {
        w: lerp(a[1], b[1], f),
        d: lerp(a[2], b[2], f),
        cz: lerp(a[3], b[3], f),
        p: lerp(a[4], b[4], f),
      };
    }
  }
  return { w: last[1], d: last[2], cz: last[3], p: last[4] };
}

function sampleTshirtProfile(y, bodyStyle = "male") {
  return sampleProfileTable(bodyStyle === "female" ? TSHIRT_FEMALE_PROFILE : TSHIRT_PROFILE, y);
}

// Anatomical GLB skin envelope tables (y, centerZ, and 17 half-circle radial distances from +Z front to -Z back)
// sampled directly from avatar_S.glb (Female) and avatar_male_S.glb (Male normalized to cloth scale)
// with gentle convex bridging across cleavage & spine valleys so T-shirts drape naturally without chest boxes.
const FEMALE_SKIN_TABLE = [
  [0.78, -0.0109, 0.0785, 0.0785, 0.0873, 0.1234, 0.1616, 0.1848, 0.1965, 0.2011, 0.2013, 0.199, 0.192, 0.177, 0.1584, 0.131, 0.0985, 0.078, 0.068],
  [0.815, -0.0147, 0.078, 0.082, 0.0981, 0.1335, 0.1698, 0.1918, 0.1984, 0.2004, 0.2003, 0.1969, 0.1892, 0.1751, 0.1585, 0.1394, 0.1176, 0.0847, 0.075],
  [0.85, -0.0212, 0.0916, 0.0929, 0.1091, 0.1461, 0.1783, 0.1948, 0.2003, 0.2002, 0.1981, 0.1926, 0.1827, 0.1718, 0.1606, 0.1464, 0.1302, 0.1161, 0.1055],
  [0.885, -0.0239, 0.117, 0.122, 0.134, 0.154, 0.1784, 0.193, 0.1972, 0.1958, 0.1895, 0.1793, 0.1771, 0.1673, 0.1591, 0.1471, 0.1323, 0.1175, 0.110],
  [0.895, -0.0219, 0.1175, 0.1289, 0.1449, 0.1646, 0.1856, 0.1933, 0.1933, 0.1933, 0.1913, 0.1842, 0.1781, 0.1723, 0.1653, 0.1554, 0.143, 0.1285, 0.1123],
  [0.93, -0.0121, 0.1199, 0.1283, 0.1397, 0.1541, 0.1696, 0.1799, 0.1841, 0.1841, 0.1824, 0.1787, 0.1738, 0.1694, 0.1651, 0.1593, 0.1463, 0.1326, 0.1189],
  [0.97, -0.001, 0.118, 0.1268, 0.1371, 0.1486, 0.1605, 0.1671, 0.1738, 0.1742, 0.1742, 0.1703, 0.1666, 0.1629, 0.1591, 0.1512, 0.1399, 0.1255, 0.1112],
  [1.01, 0.0142, 0.1076, 0.1147, 0.123, 0.1323, 0.1424, 0.1527, 0.1577, 0.1627, 0.1627, 0.1612, 0.1584, 0.1536, 0.1466, 0.1396, 0.1287, 0.1179, 0.1073],
  [1.05, 0.023, 0.0941, 0.1012, 0.1106, 0.1208, 0.1309, 0.1385, 0.1444, 0.1476, 0.1476, 0.1457, 0.1428, 0.1399, 0.1318, 0.1221, 0.1099, 0.1, 0.0911],
  [1.09, 0.0379, 0.0894, 0.0918, 0.0958, 0.1022, 0.1107, 0.1199, 0.125, 0.1288, 0.1307, 0.131, 0.1323, 0.1288, 0.1206, 0.1096, 0.1019, 0.0952, 0.0888],
  [1.13, 0.0418, 0.1, 0.1031, 0.1062, 0.1099, 0.114, 0.1183, 0.1226, 0.1249, 0.1238, 0.124, 0.1223, 0.1191, 0.115, 0.1109, 0.1068, 0.1028, 0.0974],
  [1.17, 0.0376, 0.1101, 0.1154, 0.1211, 0.127, 0.1308, 0.1321, 0.1328, 0.1334, 0.1336, 0.1348, 0.1372, 0.137, 0.1339, 0.1292, 0.1226, 0.116, 0.109],
  [1.21, 0.0378, 0.1152, 0.1237, 0.1348, 0.1459, 0.1484, 0.1452, 0.1445, 0.144, 0.1442, 0.1457, 0.1476, 0.1477, 0.1465, 0.1429, 0.1329, 0.1237, 0.1148],
  [1.25, 0.038, 0.1286, 0.1411, 0.1538, 0.163, 0.163, 0.1618, 0.1593, 0.1602, 0.1662, 0.1763, 0.1876, 0.1876, 0.1738, 0.1623, 0.1516, 0.1405, 0.1294],
  [1.29, 0.0366, 0.1272, 0.14, 0.1531, 0.1617, 0.1617, 0.1613, 0.1608, 0.1629, 0.1694, 0.1804, 0.1931, 0.1931, 0.1931, 0.1749, 0.1583, 0.1427, 0.1275],
  [1.33, 0.0197, 0.1131, 0.1217, 0.1331, 0.1457, 0.1534, 0.1624, 0.1721, 0.1752, 0.1805, 0.1877, 0.1955, 0.1955, 0.1787, 0.1604, 0.1426, 0.1256, 0.1089],
  [1.36, 0.0006, 0.0857, 0.1023, 0.1192, 0.1334, 0.1491, 0.166, 0.1833, 0.1857, 0.1884, 0.1913, 0.1913, 0.1913, 0.1637, 0.1399, 0.1202, 0.1035, 0.088],
  [1.385, -0.0094, 0.0815, 0.091, 0.1051, 0.1244, 0.148, 0.1731, 0.1866, 0.1876, 0.1888, 0.19, 0.19, 0.1632, 0.1397, 0.1199, 0.1035, 0.0896, 0.0765],
  [1.405, -0.0113, 0.075, 0.0802, 0.0906, 0.1082, 0.1318, 0.1587, 0.1864, 0.187, 0.1877, 0.1877, 0.1824, 0.1551, 0.132, 0.1124, 0.096, 0.0821, 0.069],
  [1.422, -0.0122, 0.068, 0.0729, 0.0802, 0.093, 0.1154, 0.1474, 0.1829, 0.184, 0.1846, 0.1846, 0.16, 0.138, 0.1186, 0.1019, 0.0882, 0.077, 0.0667],
  [1.436, -0.0141, 0.0629, 0.0655, 0.0698, 0.0794, 0.0983, 0.1259, 0.1567, 0.1713, 0.1713, 0.1635, 0.1411, 0.1213, 0.1042, 0.0901, 0.0788, 0.0696, 0.061],
  [1.448, -0.0107, 0.059, 0.0601, 0.0619, 0.0659, 0.0744, 0.0876, 0.1037, 0.1204, 0.1211, 0.1211, 0.1155, 0.1043, 0.0932, 0.0822, 0.0722, 0.0635, 0.0552],
  [1.46, -0.0041, 0.0557, 0.0559, 0.0566, 0.0581, 0.0615, 0.0678, 0.0767, 0.0869, 0.0971, 0.0987, 0.0987, 0.0937, 0.0887, 0.0781, 0.0691, 0.062, 0.0554],
];

const MALE_SKIN_TABLE = [
  [0.78, -0.0175, 0.0967, 0.1036, 0.1155, 0.1314, 0.1558, 0.1737, 0.1823, 0.1859, 0.1858, 0.1809, 0.17, 0.1618, 0.1496, 0.1326, 0.1094, 0.0796, 0.0683],
  [0.815, -0.0121, 0.1096, 0.1107, 0.1176, 0.1314, 0.1507, 0.1662, 0.1778, 0.1809, 0.1816, 0.1779, 0.1687, 0.1626, 0.1521, 0.139, 0.1215, 0.1093, 0.1017],
  [0.85, -0.011, 0.1128, 0.1141, 0.1177, 0.1288, 0.15, 0.1667, 0.1752, 0.1767, 0.1772, 0.1725, 0.1681, 0.1593, 0.1523, 0.1407, 0.1269, 0.1133, 0.1109],
  [0.88, -0.0106, 0.1131, 0.1216, 0.1322, 0.1446, 0.1576, 0.1696, 0.1735, 0.1738, 0.1738, 0.1715, 0.1666, 0.1617, 0.1551, 0.1467, 0.1351, 0.1241, 0.1133],
  [0.92, -0.0031, 0.1171, 0.1222, 0.1295, 0.139, 0.1499, 0.1612, 0.1684, 0.1688, 0.1688, 0.168, 0.1646, 0.1612, 0.1564, 0.1485, 0.1389, 0.1282, 0.1177],
  [0.96, 0.0058, 0.114, 0.1181, 0.1242, 0.1329, 0.1432, 0.1541, 0.1593, 0.1606, 0.1606, 0.16, 0.1595, 0.1572, 0.1495, 0.1406, 0.1318, 0.1228, 0.1138],
  [1.01, 0.0114, 0.1107, 0.1184, 0.1262, 0.1323, 0.1385, 0.1444, 0.1505, 0.1548, 0.1588, 0.1588, 0.1588, 0.1542, 0.1453, 0.1348, 0.126, 0.1187, 0.1119],
  [1.05, 0.0205, 0.1028, 0.1123, 0.1183, 0.1248, 0.1324, 0.1407, 0.149, 0.1515, 0.1519, 0.1524, 0.1524, 0.1482, 0.143, 0.1378, 0.1258, 0.1146, 0.1037],
  [1.09, 0.018, 0.1074, 0.1165, 0.1216, 0.1281, 0.136, 0.1444, 0.1482, 0.1568, 0.1708, 0.1869, 0.1961, 0.1961, 0.1661, 0.147, 0.1327, 0.1215, 0.1113],
  [1.13, 0.0166, 0.1192, 0.1232, 0.1286, 0.1349, 0.1415, 0.1455, 0.1526, 0.1635, 0.1778, 0.1861, 0.2004, 0.2017, 0.1709, 0.1507, 0.1354, 0.1233, 0.1123],
  [1.17, 0.0154, 0.1172, 0.1242, 0.1319, 0.1399, 0.1449, 0.1522, 0.1628, 0.1746, 0.1805, 0.1901, 0.2013, 0.2044, 0.1761, 0.1558, 0.1401, 0.1272, 0.1155],
  [1.21, 0.0134, 0.121, 0.1287, 0.1366, 0.1427, 0.1486, 0.1565, 0.1669, 0.1782, 0.1833, 0.193, 0.2047, 0.2047, 0.1808, 0.1604, 0.1442, 0.1314, 0.1198],
  [1.25, 0.0116, 0.1234, 0.1335, 0.1437, 0.1536, 0.1635, 0.1684, 0.1738, 0.1795, 0.1833, 0.1921, 0.2032, 0.2032, 0.1849, 0.1672, 0.1509, 0.136, 0.1234],
  [1.29, 0.0099, 0.1243, 0.1335, 0.1441, 0.1558, 0.168, 0.1782, 0.1842, 0.1842, 0.1779, 0.1878, 0.2035, 0.2035, 0.1945, 0.1719, 0.153, 0.1372, 0.1224],
  [1.33, 0.0044, 0.1092, 0.1209, 0.1343, 0.1496, 0.1662, 0.1831, 0.1879, 0.1879, 0.18, 0.1882, 0.2024, 0.2024, 0.183, 0.1606, 0.1425, 0.1278, 0.1144],
  [1.36, -0.0024, 0.1028, 0.1106, 0.1219, 0.1377, 0.1573, 0.1786, 0.2003, 0.2003, 0.1985, 0.1975, 0.1971, 0.1967, 0.1679, 0.1448, 0.1275, 0.1143, 0.1024],
  [1.385, -0.0053, 0.0922, 0.0983, 0.1071, 0.1204, 0.1404, 0.1667, 0.1953, 0.1956, 0.196, 0.1966, 0.1966, 0.1712, 0.1476, 0.128, 0.1127, 0.1004, 0.089],
  [1.405, -0.0065, 0.0812, 0.0865, 0.0932, 0.1046, 0.1251, 0.1546, 0.1874, 0.1967, 0.1967, 0.1929, 0.1892, 0.1608, 0.1371, 0.1183, 0.1035, 0.0914, 0.0801],
  [1.422, -0.0071, 0.0721, 0.075, 0.0797, 0.088, 0.1031, 0.1261, 0.1544, 0.1843, 0.1857, 0.1857, 0.1638, 0.1413, 0.1211, 0.1039, 0.0904, 0.0801, 0.0711],
  [1.436, -0.0022, 0.0692, 0.0692, 0.0695, 0.0728, 0.0813, 0.0966, 0.1175, 0.1403, 0.1483, 0.1483, 0.1393, 0.129, 0.1122, 0.0972, 0.0857, 0.0766, 0.0684],
  [1.448, 0.0008, 0.0692, 0.0692, 0.0673, 0.067, 0.0704, 0.0787, 0.0916, 0.1073, 0.1238, 0.1263, 0.1263, 0.1165, 0.1066, 0.0943, 0.0838, 0.0748, 0.0662],
  [1.46, 0.0047, 0.0675, 0.0675, 0.0652, 0.0637, 0.0641, 0.0677, 0.0756, 0.0867, 0.099, 0.1079, 0.1079, 0.1079, 0.0979, 0.0886, 0.0808, 0.0741, 0.0679],
];

// Torso-only surface tables (hips + torso_upper without arms) for snug tailored shirts & sleeveless tops
const FEMALE_TORSO_ONLY_TABLE = [
  [0.78, -0.0109, 0.08, 0.0885, 0.1063, 0.1313, 0.1616, 0.1848, 0.1957, 0.1998, 0.2, 0.1988, 0.192, 0.177, 0.1584, 0.131, 0.107, 0.0916, 0.08],
  [0.815, -0.014, 0.08, 0.092, 0.1113, 0.1369, 0.1682, 0.191, 0.1982, 0.2002, 0.2002, 0.197, 0.1894, 0.1754, 0.159, 0.14, 0.1154, 0.0962, 0.0808],
  [0.85, -0.0211, 0.0894, 0.1016, 0.1208, 0.1464, 0.1779, 0.1948, 0.2003, 0.2002, 0.1969, 0.1926, 0.1824, 0.1719, 0.1606, 0.1465, 0.1302, 0.1146, 0.1036],
  [0.885, -0.0246, 0.116, 0.1202, 0.1326, 0.1519, 0.1775, 0.1927, 0.1973, 0.1944, 0.1867, 0.1787, 0.1769, 0.167, 0.1587, 0.1459, 0.1317, 0.1174, 0.108],
  [0.93, -0.014, 0.1222, 0.1221, 0.1286, 0.141, 0.1592, 0.1768, 0.1824, 0.1847, 0.1787, 0.1741, 0.1691, 0.1676, 0.1609, 0.151, 0.1348, 0.1227, 0.1156],
  [0.97, -0.0019, 0.1179, 0.1215, 0.1272, 0.1382, 0.1548, 0.1634, 0.1707, 0.1743, 0.1727, 0.168, 0.1643, 0.1625, 0.1561, 0.1439, 0.13, 0.1178, 0.1103],
  [1.01, 0.0136, 0.1069, 0.1099, 0.1172, 0.1255, 0.1384, 0.1511, 0.1579, 0.1632, 0.163, 0.1592, 0.1546, 0.1498, 0.1399, 0.1326, 0.1211, 0.1104, 0.1043],
  [1.05, 0.023, 0.0905, 0.0961, 0.1035, 0.1151, 0.1255, 0.1348, 0.1392, 0.1476, 0.1457, 0.1469, 0.144, 0.1369, 0.1245, 0.1136, 0.1017, 0.0945, 0.0911],
  [1.09, 0.0379, 0.0843, 0.0899, 0.0939, 0.0959, 0.1024, 0.1131, 0.1236, 0.1276, 0.1293, 0.1292, 0.129, 0.1227, 0.1126, 0.1022, 0.096, 0.0912, 0.0853],
  [1.13, 0.0418, 0.0988, 0.1018, 0.1023, 0.1061, 0.1094, 0.1172, 0.1203, 0.1227, 0.1238, 0.1223, 0.1199, 0.1175, 0.1128, 0.1088, 0.1048, 0.1018, 0.0938],
  [1.17, 0.0377, 0.1077, 0.1119, 0.117, 0.1237, 0.1289, 0.1314, 0.1326, 0.1328, 0.1323, 0.1328, 0.1342, 0.1351, 0.1324, 0.126, 0.1189, 0.1127, 0.108],
  [1.21, 0.0384, 0.1129, 0.1177, 0.1273, 0.1422, 0.1466, 0.1442, 0.1425, 0.1408, 0.1464, 0.1593, 0.172, 0.174, 0.154, 0.139, 0.1274, 0.1175, 0.1124],
  [1.25, 0.0381, 0.1286, 0.1341, 0.1451, 0.1621, 0.163, 0.1603, 0.1554, 0.1518, 0.1554, 0.1654, 0.1753, 0.181, 0.167, 0.1546, 0.1449, 0.1336, 0.1267],
  [1.29, 0.0348, 0.1283, 0.1343, 0.1458, 0.1633, 0.1626, 0.1616, 0.1577, 0.1588, 0.164, 0.166, 0.172, 0.179, 0.168, 0.157, 0.146, 0.1303, 0.1194],
  [1.33, 0.0172, 0.088, 0.116, 0.1282, 0.1433, 0.1512, 0.1567, 0.1618, 0.169, 0.1671, 0.1687, 0.172, 0.176, 0.162, 0.144, 0.1263, 0.111, 0.1003],
  [1.36, 0.0025, 0.0779, 0.0882, 0.1029, 0.1218, 0.1369, 0.153, 0.174, 0.176, 0.178, 0.18, 0.178, 0.164, 0.144, 0.1269, 0.1088, 0.0953, 0.0856],
  [1.385, -0.0082, 0.076, 0.0805, 0.0889, 0.1031, 0.1245, 0.148, 0.176, 0.178, 0.18, 0.178, 0.168, 0.148, 0.128, 0.1103, 0.0946, 0.0829, 0.0745],
  [1.405, -0.0142, 0.068, 0.072, 0.08, 0.094, 0.116, 0.144, 0.172, 0.176, 0.174, 0.168, 0.149, 0.13, 0.113, 0.0979, 0.0829, 0.0723, 0.0647],
  [1.422, -0.0159, 0.062, 0.065, 0.071, 0.082, 0.102, 0.13, 0.158, 0.166, 0.165, 0.156, 0.136, 0.118, 0.101, 0.086, 0.0747, 0.067, 0.0621],
  [1.436, -0.0223, 0.058, 0.06, 0.064, 0.071, 0.084, 0.105, 0.132, 0.148, 0.146, 0.13, 0.114, 0.1, 0.088, 0.078, 0.07, 0.064, 0.06],
  [1.448, -0.0239, 0.056, 0.057, 0.059, 0.063, 0.071, 0.083, 0.098, 0.114, 0.116, 0.106, 0.094, 0.084, 0.076, 0.068, 0.062, 0.058, 0.056],
];

const MALE_TORSO_ONLY_TABLE = [
  [0.78, -0.0196, 0.1045, 0.1154, 0.129, 0.1478, 0.1714, 0.1862, 0.1932, 0.1945, 0.1936, 0.1891, 0.181, 0.1727, 0.1637, 0.148, 0.1219, 0.0955, 0.0729],
  [0.815, -0.0138, 0.1221, 0.1246, 0.1325, 0.1458, 0.1652, 0.1798, 0.1874, 0.1895, 0.1886, 0.186, 0.1797, 0.1729, 0.1648, 0.1534, 0.138, 0.1226, 0.1122],
  [0.85, -0.0123, 0.1263, 0.1272, 0.1337, 0.1458, 0.1638, 0.1784, 0.1855, 0.1851, 0.1843, 0.1804, 0.1754, 0.1707, 0.1653, 0.155, 0.1431, 0.131, 0.1242],
  [0.885, -0.0117, 0.1265, 0.1287, 0.1347, 0.1461, 0.1624, 0.1751, 0.1805, 0.1815, 0.1801, 0.1756, 0.1722, 0.1678, 0.1628, 0.1536, 0.1411, 0.1306, 0.1254],
  [0.93, -0.0018, 0.1323, 0.1316, 0.1338, 0.1414, 0.1526, 0.1629, 0.1719, 0.1746, 0.1746, 0.1721, 0.1701, 0.1677, 0.1633, 0.1559, 0.1461, 0.1348, 0.1289],
  [0.97, 0.0072, 0.1266, 0.1298, 0.1327, 0.1411, 0.1491, 0.1593, 0.1639, 0.1647, 0.165, 0.1668, 0.167, 0.1621, 0.1523, 0.1455, 0.1381, 0.1312, 0.1269],
  [1.01, 0.0128, 0.1227, 0.1265, 0.1344, 0.1393, 0.1452, 0.1507, 0.1548, 0.1615, 0.1641, 0.1664, 0.1654, 0.1592, 0.1519, 0.1383, 0.1304, 0.1265, 0.1233],
  [1.05, 0.0229, 0.115, 0.1196, 0.1291, 0.13, 0.1357, 0.1421, 0.1543, 0.1574, 0.1586, 0.1597, 0.1605, 0.1568, 0.1509, 0.1433, 0.1303, 0.1207, 0.1159],
  [1.09, 0.0202, 0.1203, 0.1263, 0.1327, 0.1335, 0.1397, 0.1517, 0.1526, 0.1578, 0.168, 0.18, 0.188, 0.172, 0.1579, 0.1448, 0.1351, 0.1257, 0.1213],
  [1.13, 0.0186, 0.1237, 0.131, 0.1351, 0.14, 0.1507, 0.1514, 0.1555, 0.1673, 0.178, 0.186, 0.194, 0.198, 0.178, 0.1568, 0.142, 0.134, 0.1315],
  [1.17, 0.0172, 0.1285, 0.1339, 0.1394, 0.1506, 0.1516, 0.1556, 0.1581, 0.1685, 0.182, 0.1859, 0.194, 0.204, 0.181, 0.1595, 0.1432, 0.1334, 0.1291],
  [1.21, 0.015, 0.1332, 0.1355, 0.1433, 0.1542, 0.1592, 0.1589, 0.1641, 0.1717, 0.183, 0.1869, 0.195, 0.204, 0.182, 0.162, 0.1468, 0.1377, 0.1341],
  [1.25, 0.013, 0.1376, 0.1427, 0.1531, 0.1635, 0.1709, 0.1785, 0.1795, 0.1878, 0.18, 0.182, 0.193, 0.204, 0.186, 0.1726, 0.1546, 0.1425, 0.1361],
  [1.29, 0.0111, 0.1358, 0.1425, 0.1513, 0.162, 0.1729, 0.1854, 0.1935, 0.1925, 0.1928, 0.196, 0.204, 0.205, 0.19, 0.1731, 0.1548, 0.143, 0.137],
  [1.33, 0.0053, 0.1274, 0.1312, 0.1402, 0.1523, 0.1679, 0.1829, 0.194, 0.195, 0.195, 0.196, 0.202, 0.202, 0.181, 0.1594, 0.1427, 0.1322, 0.1272],
  [1.36, -0.0027, 0.1049, 0.1149, 0.128, 0.1388, 0.1552, 0.1742, 0.194, 0.2, 0.2, 0.2, 0.198, 0.184, 0.1607, 0.1402, 0.126, 0.1169, 0.1124],
  [1.385, -0.0055, 0.1006, 0.1061, 0.1122, 0.1201, 0.1359, 0.1587, 0.185, 0.196, 0.198, 0.198, 0.194, 0.168, 0.1451, 0.127, 0.1145, 0.1066, 0.1001],
  [1.405, -0.0076, 0.088, 0.092, 0.0976, 0.1057, 0.1153, 0.137, 0.166, 0.192, 0.194, 0.19, 0.178, 0.154, 0.1327, 0.1159, 0.1043, 0.097, 0.0895],
  [1.422, -0.0113, 0.078, 0.082, 0.0867, 0.0925, 0.1024, 0.1206, 0.1458, 0.172, 0.184, 0.178, 0.152, 0.132, 0.1165, 0.1054, 0.0986, 0.0875, 0.078],
  [1.436, -0.0142, 0.074, 0.076, 0.08, 0.0841, 0.0898, 0.1032, 0.1228, 0.145, 0.152, 0.148, 0.13, 0.114, 0.0965, 0.0842, 0.0786, 0.076, 0.074],
  [1.448, -0.0251, 0.07, 0.072, 0.075, 0.08, 0.088, 0.096, 0.108, 0.122, 0.124, 0.12, 0.106, 0.09, 0.0787, 0.0706, 0.0695, 0.068, 0.068],
];

// Measured upper-to-wrist arm cross-sections [y, centerX, radiusX, centerZ, radiusZ]
const FEMALE_ARM_TABLE = [
  [0.87, 0.2665, 0.0220, 0.0105, 0.0352],
  [0.90, 0.2632, 0.0241, 0.0053, 0.0336],
  [0.93, 0.2544, 0.0284, -0.0022, 0.0326],
  [0.96, 0.2448, 0.0323, -0.0084, 0.0351],
  [1.00, 0.2324, 0.0378, -0.0130, 0.0377],
  [1.04, 0.2237, 0.0430, -0.0158, 0.0399],
  [1.08, 0.2152, 0.0453, -0.0228, 0.0394],
  [1.12, 0.2080, 0.0417, -0.0284, 0.0366],
  [1.16, 0.1980, 0.0387, -0.0241, 0.0420],
  [1.20, 0.1950, 0.0363, -0.0231, 0.0446],
  [1.24, 0.1930, 0.0353, -0.0219, 0.0491],
  [1.28, 0.1936, 0.0337, -0.0195, 0.0548],
  [1.32, 0.1959, 0.0343, -0.0133, 0.0634],
  [1.35, 0.1984, 0.0316, -0.0106, 0.0660],
  [1.37, 0.1950, 0.0336, -0.0086, 0.0649],
  [1.39, 0.1944, 0.0300, -0.0052, 0.0583],
  [1.41, 0.1916, 0.0228, -0.0033, 0.0477],
];

const MALE_ARM_TABLE = [
  [0.87, 0.2722, 0.0269, 0.0174, 0.0399],
  [0.90, 0.2659, 0.0300, 0.0089, 0.0433],
  [0.93, 0.2548, 0.0349, -0.0035, 0.0441],
  [0.96, 0.2453, 0.0432, -0.0167, 0.0476],
  [1.00, 0.2369, 0.0500, -0.0235, 0.0530],
  [1.04, 0.2322, 0.0510, -0.0286, 0.0542],
  [1.08, 0.2284, 0.0501, -0.0392, 0.0520],
  [1.12, 0.2240, 0.0413, -0.0373, 0.0526],
  [1.16, 0.2192, 0.0368, -0.0351, 0.0600],
  [1.20, 0.2188, 0.0373, -0.0346, 0.0649],
  [1.24, 0.2175, 0.0356, -0.0302, 0.0688],
  [1.28, 0.2186, 0.0354, -0.0162, 0.0819],
  [1.32, 0.2186, 0.0360, -0.0145, 0.0914],
  [1.35, 0.2164, 0.0352, -0.0120, 0.0858],
  [1.37, 0.2103, 0.0352, -0.0112, 0.0783],
  [1.39, 0.2054, 0.0304, -0.0091, 0.0672],
  [1.41, 0.1940, 0.0184, -0.0116, 0.0502],
];

// Measured head neck cylinder [y, cz, 17 half-circle radial distances] for flush 0mm-gap collar binding
const FEMALE_NECK_TABLE = [
  [1.402, -0.0118, 0.0680, 0.0695, 0.0715, 0.0740, 0.0760, 0.0760, 0.0750, 0.0740, 0.0730, 0.0760, 0.0820, 0.0860, 0.0840, 0.0760, 0.0700, 0.0660, 0.0640],
  [1.425, -0.0134, 0.0645, 0.0665, 0.0685, 0.0710, 0.0735, 0.0745, 0.0745, 0.0740, 0.0735, 0.0770, 0.0850, 0.0900, 0.0900, 0.0850, 0.0755, 0.0690, 0.0660],
  [1.440, -0.0125, 0.0598, 0.0615, 0.0630, 0.0655, 0.0690, 0.0720, 0.0730, 0.0735, 0.0735, 0.0790, 0.0870, 0.0895, 0.0895, 0.0821, 0.0747, 0.0643, 0.0571],
  [1.452, -0.0076, 0.0561, 0.0567, 0.0582, 0.0592, 0.0627, 0.0670, 0.0715, 0.0745, 0.0765, 0.0820, 0.0870, 0.0870, 0.0864, 0.0830, 0.0689, 0.0607, 0.0549],
  [1.464, -0.0023, 0.0543, 0.0543, 0.0543, 0.0550, 0.0573, 0.0603, 0.0649, 0.0737, 0.0820, 0.0860, 0.0879, 0.0879, 0.0825, 0.0680, 0.0622, 0.0573, 0.0535],
];

const MALE_NECK_TABLE = [
  [1.402, -0.0065, 0.078, 0.078, 0.079, 0.080, 0.081, 0.082, 0.081, 0.079, 0.077, 0.082, 0.090, 0.095, 0.094, 0.088, 0.078, 0.074, 0.072],
  [1.425, -0.0058, 0.0705, 0.0715, 0.0715, 0.0713, 0.0749, 0.0766, 0.0766, 0.076, 0.076, 0.082, 0.091, 0.097, 0.097, 0.095, 0.0853, 0.0722, 0.0722],
  [1.440, -0.0022, 0.0692, 0.0692, 0.0667, 0.0661, 0.0679, 0.0737, 0.0737, 0.0737, 0.074, 0.082, 0.090, 0.096, 0.096, 0.089, 0.0761, 0.0742, 0.0684],
  [1.452, 0.0024, 0.0679, 0.0679, 0.0654, 0.0616, 0.0629, 0.0654, 0.0691, 0.0695, 0.0726, 0.077, 0.0873, 0.0921, 0.0921, 0.0899, 0.0802, 0.0745, 0.0678],
  [1.464, 0.0083, 0.0649, 0.0649, 0.0631, 0.058, 0.0585, 0.0606, 0.0623, 0.069, 0.0734, 0.0851, 0.0886, 0.0908, 0.0908, 0.0884, 0.0777, 0.0697, 0.0649],
];

function samplePolarTableAt(table, y, cosT) {
  const K = 17;
  const ang = Math.acos(clamp(cosT, -1, 1));
  const kf = clamp((ang / Math.PI) * (K - 1), 0, K - 1);
  const k0 = Math.floor(kf);
  const k1 = Math.min(K - 1, k0 + 1);
  const kt = kf - k0;

  let i0 = 0;
  let i1 = 0;
  let yt = 0;
  if (y <= table[0][0]) {
    i0 = 0; i1 = 0; yt = 0;
  } else if (y >= table[table.length - 1][0]) {
    i0 = table.length - 1; i1 = table.length - 1; yt = 0;
  } else {
    for (let i = 0; i < table.length - 1; i++) {
      if (y >= table[i][0] && y <= table[i + 1][0]) {
        i0 = i; i1 = i + 1;
        yt = (y - table[i][0]) / Math.max(1e-6, table[i + 1][0] - table[i][0]);
        break;
      }
    }
  }
  const row0 = table[i0];
  const row1 = table[i1];
  const cz = lerp(row0[1], row1[1], yt);
  const r0 = lerp(row0[2 + k0], row0[2 + k1], kt);
  const r1 = lerp(row1[2 + k0], row1[2 + k1], kt);
  return { r: lerp(r0, r1, yt), cz };
}

function sampleArmTableAt(table, y) {
  if (y <= table[0][0]) {
    const [, cx, rx, cz, rz] = table[0];
    return { cx, rx, cz, rz };
  }
  const last = table[table.length - 1];
  if (y >= last[0]) {
    const [, cx, rx, cz, rz] = last;
    return { cx, rx, cz, rz };
  }
  for (let i = 0; i < table.length - 1; i++) {
    const a = table[i], b = table[i + 1];
    if (y >= a[0] && y <= b[0]) {
      const f = (y - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return {
        cx: lerp(a[1], b[1], f),
        rx: lerp(a[2], b[2], f),
        cz: lerp(a[3], b[3], f),
        rz: lerp(a[4], b[4], f),
      };
    }
  }
  return { cx: last[1], rx: last[2], cz: last[3], rz: last[4] };
}

function samplePolyline(ctrl, y) {
  if (y >= ctrl[0].p[1]) return { x: ctrl[0].p[0], y, z: ctrl[0].p[2], rx: ctrl[0].rx, rz: ctrl[0].rz };
  const last = ctrl[ctrl.length - 1];
  if (y <= last.p[1]) return { x: last.p[0], y, z: last.p[2], rx: last.rx, rz: last.rz };
  for (let i = 0; i < ctrl.length - 1; i++) {
    const a = ctrl[i];
    const b = ctrl[i + 1];
    if (y <= a.p[1] && y >= b.p[1]) {
      const t = (a.p[1] - y) / Math.max(1e-6, a.p[1] - b.p[1]);
      return {
        x: lerp(a.p[0], b.p[0], t),
        y,
        z: lerp(a.p[2], b.p[2], t),
        rx: lerp(a.rx, b.rx, t),
        rz: lerp(a.rz, b.rz, t),
      };
    }
  }
  return { x: last.p[0], y, z: last.p[2], rx: last.rx, rz: last.rz };
}

/**
 * Helper to accumulate indexed triangle geometry cleanly, with split-panel UVs
 * (front faces u in [0.02..0.48], back faces u in [0.52..0.98]) and seamless fabric UVs.
 */
class MeshBuilder {
  constructor() {
    this.pos = [];
    this.uvPhoto = [];
    this.uvFabric = [];
    this.regions = []; // 0 = torso/main front, 1 = sleeve, 2 = collar/hood
    // Continuous arc length (metres) around closed rings, -1 when unknown; lets sleeves be
    // unrolled like real fabric in "smart" photo mapping instead of planar-projected.
    this.arcSmart = [];
    this.shades = [];
    this.seamBlend = [];
    this.stitch = []; // vec4: [partType, seamDistCm, arcMeters, foldWave]
    this.idx = [];
  }

  addPanelGrid(rows, closedSeams = true, fabricTileMeters = 0.55, regionId = 0) {
    // Split every closed ring into Front panel (-PI/2 .. +PI/2) and Back panel (+PI/2 .. 3PI/2)
    // so zero triangles cross the [Front | Back] texture atlas split!
    const numRows = rows.length;
    if (numRows < 2) return;
    const cols = rows[0].length;

    if (!closedSeams) {
      const base = this.pos.length / 3;
      for (let r = 0; r < numRows; r++) {
        for (let c = 0; c < cols; c++) {
          const pt = rows[r][c];
          this.pos.push(pt.x, pt.y, pt.z);
          this.uvPhoto.push(pt.uPhoto ?? 0.25, pt.vPhoto ?? 0.5);
          this.uvFabric.push((pt.uFab ?? c / (cols - 1)) / fabricTileMeters, (pt.vFab ?? r / (numRows - 1)) / fabricTileMeters);
          this.arcSmart.push(-1);
          this.regions.push(regionId);
          this.shades.push(pt.shade ?? 1.0);
          this.seamBlend.push(pt.seamBlend ?? 0);
          const st = pt.stitch || [regionId, 99, 0, 0];
          this.stitch.push(st[0], st[1], st[2], st[3]);
        }
      }
      for (let r = 0; r < numRows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const a = base + r * cols + c;
          const b = a + 1;
          const d = a + cols;
          const e = d + 1;
          this.idx.push(a, b, e, a, e, d);
        }
      }
      return;
    }

    // Ring must have count divisible by 4:
    // j=0 is +Z (center front), j=N/4 is +X seam, j=N/2 is -Z (center back), j=3N/4 is -X seam
    const q = Math.floor(cols / 4);
    const frontIndices = [];
    for (let j = 3 * q; j <= cols; j++) frontIndices.push(j % cols);
    for (let j = 1; j <= q; j++) frontIndices.push(j);

    const backIndices = [];
    for (let j = q; j <= 3 * q; j++) backIndices.push(j);

    const addSubGrid = (colList, isFront) => {
      const base = this.pos.length / 3;
      const m = colList.length;
      for (let r = 0; r < numRows; r++) {
        for (let ci = 0; ci < m; ci++) {
          const pt = rows[r][colList[ci]];
          this.pos.push(pt.x, pt.y, pt.z);
          this.uvPhoto.push(isFront ? 0.25 : 0.75, pt.vPhoto);
          // Back sub-grid spans ring steps q..3q, front spans 3q..N+q: t = steps from the +X seam
          const tSteps = isFront ? 2 * q + ci : ci;
          this.arcSmart.push(pt.circumference ? (tSteps / cols) * pt.circumference : -1);
          this.regions.push(regionId);
          this.shades.push(pt.shade ?? 1.0);
          this.seamBlend.push(pt.seamBlend ?? 0);
          const st = pt.stitch || [regionId, 99, 0, 0];
          this.stitch.push(st[0], st[1], st[2], st[3]);
          // Continuous circumferential arc u along ring (prevents wrap discontinuity on fabric)
          const uRing = (isFront ? ci : (m - 1 - ci)) / (m - 1);
          this.uvFabric.push(
            (pt.uFab !== undefined ? pt.uFab : uRing * (pt.circumference ?? 0.5)) / fabricTileMeters,
            (pt.vFab !== undefined ? pt.vFab : pt.y) / fabricTileMeters
          );
        }
      }
      for (let r = 0; r < numRows - 1; r++) {
        for (let ci = 0; ci < m - 1; ci++) {
          const a = base + r * m + ci;
          const b = a + 1;
          const d = a + m;
          const e = d + 1;
          this.idx.push(a, b, e, a, e, d);
        }
      }
    };

    addSubGrid(frontIndices, true);
    addSubGrid(backIndices, false);
  }

  /**
   * Computes smooth vertex normals from indexed triangles and builds typed arrays.
   */
  build(boundsOverride = null) {
    const vertCount = this.pos.length / 3;
    const positions = new Float32Array(this.pos);
    const uvPhoto = new Float32Array(this.uvPhoto);
    const uvSmart = new Float32Array(this.uvPhoto.length);
    const uvFabric = new Float32Array(this.uvFabric);
    const regions = new Uint8Array(this.regions);
    const indices = new Uint32Array(this.idx);
    const normals = new Float32Array(this.pos.length);

    // Compute full silhouette bounds AND torso-only bounds for clean smart chest projection
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let tMinX = Infinity, tMaxX = -Infinity, tMinY = Infinity, tMaxY = -Infinity;
    for (let i = 0; i < vertCount; i++) {
      const x = positions[i * 3];
      const y = positions[i * 3 + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (regions[i] === 0) {
        if (x < tMinX) tMinX = x;
        if (x > tMaxX) tMaxX = x;
        if (y < tMinY) tMinY = y;
        if (y > tMaxY) tMaxY = y;
      }
    }
    if (!Number.isFinite(tMinX)) {
      tMinX = minX; tMaxX = maxX; tMinY = minY; tMaxY = maxY;
    }
    if (boundsOverride) {
      minX = boundsOverride.minX ?? minX;
      maxX = boundsOverride.maxX ?? maxX;
      minY = boundsOverride.minY ?? minY;
      maxY = boundsOverride.maxY ?? maxY;
    }
    const spanX = Math.max(1e-4, maxX - minX);
    const spanY = Math.max(1e-4, maxY - minY);
    const tSpanX = Math.max(1e-4, tMaxX - tMinX);
    const tSpanY = Math.max(1e-4, tMaxY - tMinY);

    // Sleeves: unroll around the arm at the torso's texel density (shrunk only if the widest
    // sleeve would overflow the back swatch). A planar X/Y projection smeared one texel column
    // across the sleeve's side faces, producing horizontal streaks in side views.
    let maxSleeveArc = 0;
    for (let i = 0; i < vertCount; i++) {
      const arc = this.arcSmart[i];
      if (regions[i] === 1 && arc > maxSleeveArc) maxSleeveArc = arc;
    }
    const sleeveUPerMeter = maxSleeveArc > 0 ? Math.min(0.47 / tSpanX, 0.46 / maxSleeveArc) : 0;

    for (let i = 0; i < vertCount; i++) {
      const x = positions[i * 3];
      const y = positions[i * 3 + 1];
      const z = positions[i * 3 + 2];
      const uNorm = clamp((x - minX) / spanX, 0.015, 0.985);
      const vNorm = clamp((y - minY) / spanY, 0.028, 0.972);
      const isFront = uvPhoto[i * 2] < 0.5;
      uvPhoto[i * 2] = isFront ? 0.01 + uNorm * 0.48 : 0.51 + (1 - uNorm) * 0.48;
      uvPhoto[i * 2 + 1] = vNorm;

      if (regions[i] === 0) {
        const uPlanar = clamp((x - tMinX) / tSpanX, 0.0, 1.0);
        const uCyl = isFront
          ? clamp(0.5 + Math.atan2(x, Math.max(0.025, z)) / Math.PI, 0.0, 1.0)
          : clamp(0.5 + Math.atan2(x, Math.max(0.025, -z)) / Math.PI, 0.0, 1.0);
        const tu = clamp(uPlanar * 0.84 + uCyl * 0.16, 0.0, 1.0);
        const tv = clamp((y - tMinY) / tSpanY, 0.0, 1.0);
        uvSmart[i * 2] = (isFront ? 0.015 : 0.515) + tu * 0.47;
        uvSmart[i * 2 + 1] = 0.02 + tv * 0.96;
      } else if (regions[i] === 1 && sleeveUPerMeter > 0 && this.arcSmart[i] >= 0) {
        uvSmart[i * 2] = 0.515 + this.arcSmart[i] * sleeveUPerMeter;
        uvSmart[i * 2 + 1] = vNorm;
      } else {
        uvSmart[i * 2] = 0.51 + uNorm * 0.48;
        uvSmart[i * 2 + 1] = vNorm;
      }
    }

    // Accumulate area-weighted vertex normals
    for (let i = 0; i < indices.length; i += 3) {
      const ia = indices[i] * 3;
      const ib = indices[i + 1] * 3;
      const ic = indices[i + 2] * 3;
      const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
      const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2];
      const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2];
      const abx = bx - ax, aby = by - ay, abz = bz - az;
      const acx = cx - ax, acy = cy - ay, acz = cz - az;
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      normals[ia] += nx; normals[ia + 1] += ny; normals[ia + 2] += nz;
      normals[ib] += nx; normals[ib + 1] += ny; normals[ib + 2] += nz;
      normals[ic] += nx; normals[ic + 1] += ny; normals[ic + 2] += nz;
    }
    for (let i = 0; i < vertCount; i++) {
      const p = i * 3;
      const len = Math.hypot(normals[p], normals[p + 1], normals[p + 2]) || 1;
      normals[p] /= len;
      normals[p + 1] /= len;
      normals[p + 2] /= len;
    }

    // Smoothly blend upper sleeve-join normals toward adjacent torso shoulder normals
    // so set-in T-shirt shoulders drape organically without harsh facet seams.
    const torsoUpper = [];
    for (let i = 0; i < vertCount; i++) {
      if (regions[i] === 0 && positions[i * 3 + 1] >= 1.24) {
        torsoUpper.push(i);
      }
    }
    if (torsoUpper.length > 0) {
      for (let i = 0; i < vertCount; i++) {
        const blend = this.seamBlend[i] ?? 0;
        if (regions[i] !== 1 || blend <= 0.01) continue;
        const px = positions[i * 3];
        const py = positions[i * 3 + 1];
        const pz = positions[i * 3 + 2];
        let bestK = -1;
        let bestD2 = 0.0020; // ~4.5cm radius
        for (let m = 0; m < torsoUpper.length; m++) {
          const k = torsoUpper[m];
          const dx = positions[k * 3] - px;
          const dy = positions[k * 3 + 1] - py;
          const dz = positions[k * 3 + 2] - pz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestK = k;
          }
        }
        if (bestK >= 0) {
          const w = blend * 0.85;
          const p = i * 3;
          const kp = bestK * 3;
          const bx = normals[p] * (1 - w) + normals[kp] * w;
          const by = normals[p + 1] * (1 - w) + normals[kp + 1] * w;
          const bz = normals[p + 2] * (1 - w) + normals[kp + 2] * w;
          const blen = Math.hypot(bx, by, bz) || 1;
          normals[p] = bx / blen;
          normals[p + 1] = by / blen;
          normals[p + 2] = bz / blen;
        }
      }
    }

    const colors = new Float32Array(vertCount * 3);
    for (let i = 0; i < vertCount; i++) {
      const s = this.shades[i] ?? 1.0;
      colors[i * 3] = s;
      colors[i * 3 + 1] = s;
      colors[i * 3 + 2] = s;
    }

    const stitchCoords = new Float32Array(this.stitch);

    return {
      positions,
      normals,
      uvPhoto,
      uvSmart,
      uvFabric,
      regions,
      colors,
      stitchCoords,
      indices,
      bounds: { minX, maxX, minY, maxY },
    };
  }
}

function makeTurnedRing(ring, insetMeters, dyMeters, edgeBias = 0, shadeOverride = null) {
  // Offsets a ring radially toward its own centroid so open hems/cuffs form thick 3D folded edges cleanly,
  // with recessed cavity darkening on interior-facing cuff & collar linings.
  let cx = 0;
  let cz = 0;
  for (const pt of ring) {
    cx += pt.x;
    cz += pt.z;
  }
  cx /= ring.length || 1;
  cz /= ring.length || 1;
  const shade = shadeOverride ?? (Math.abs(dyMeters) >= 0.004 ? 0.70 : 0.90);
  return ring.map((pt) => {
    const dx = pt.x - cx;
    const dz = pt.z - cz;
    const rad = Math.hypot(dx, dz) || 1;
    const scale = Math.max(0.2, (rad + insetMeters) / rad);
    return {
      ...pt,
      x: cx + dx * scale,
      y: pt.y + dyMeters,
      z: cz + dz * scale + edgeBias,
      stitch: [3.0, 99, 0, 0],
      shade,
    };
  });
}

function clampVertexOutsideBodySkin(x, y, z, _cosT, bodyStyle = "female", minClearance = 0.0045, useTorsoOnly = false) {
  if (y < 0.78 || y > 1.445) return [x, z];
  const skinTab = useTorsoOnly
    ? (bodyStyle === "female" ? FEMALE_TORSO_ONLY_TABLE : MALE_TORSO_ONLY_TABLE)
    : (bodyStyle === "female" ? FEMALE_SKIN_TABLE : MALE_SKIN_TABLE);
  // Skip extreme lateral deltoid socket zone where sleeve join handles clearance
  if (!useTorsoOnly && Math.abs(x) > 0.145 && y >= 1.22 && y <= 1.405) {
    return [x, z];
  }
  const czRow = samplePolarTableAt(skinTab, y, 0).cz;
  const dx = x;
  const dz = z - czRow;
  const r = Math.hypot(dx, dz);
  if (r < 1e-4) return [x, z];
  const actualCosT = clamp(dz / r, -1, 1);
  const skin = samplePolarTableAt(skinTab, y, actualCosT);
  const minR = skin.r + minClearance;
  if (r < minR) {
    const k = minR / r;
    return [dx * k, czRow + dz * k];
  }
  return [x, z];
}

function buildTorsoRing(y, easeW, easeD, opts = {}, N = 56) {
  const base = sampleTorsoAt(y);
  const w = Math.max(0.02, (opts.overrideW ?? base.w) + easeW);
  const d = Math.max(0.02, (opts.overrideD ?? base.d) + easeD);
  const cz = opts.overrideCz ?? base.cz;
  const p = opts.overrideP ?? base.p;
  const circ = 2 * Math.PI * ((w + d) * 0.5);
  const ring = [];
  const contourSkin = opts.anatomyContour && opts.clampSkinBody
    ? (opts.torsoOnlyTable
        ? (opts.clampSkinBody === "female" ? FEMALE_TORSO_ONLY_TABLE : MALE_TORSO_ONLY_TABLE)
        : (opts.clampSkinBody === "female" ? FEMALE_SKIN_TABLE : MALE_SKIN_TABLE))
    : null;
  for (let j = 0; j < N; j++) {
    const t = (2 * Math.PI * j) / N;
    const sinT = Math.sin(t);
    const cosT = Math.cos(t);
    let x = w * sgnPow(sinT, 2 / p);
    let z = cz + d * sgnPow(cosT, 2 / p);
    if (contourSkin && !opts.overrideW) {
      const sk = samplePolarTableAt(contourSkin, y, cosT);
      const tailW = opts.fullAnatomyContour
        ? opts.anatomyContour
        : opts.anatomyContour * smoothstepRange(0.92, 1.05, y);
      let rBody = sk.r + (opts.tailoredEase ?? 0.008);
      if (opts.wovenChestBridge && contourSkin === (opts.clampSkinBody === "female" ? FEMALE_TORSO_ONLY_TABLE : MALE_TORSO_ONLY_TABLE) && cosT > 0.25) {
        // Woven cotton button-downs drape smoothly down from the bust peak instead of sucking sharply
        // into the sternum cleavage or cupping tightly underneath each breast.
        const bustSk = samplePolarTableAt(contourSkin, 1.305, cosT);
        const underBustW = smoothstepRange(1.06, 1.24, y) * (1 - smoothstepRange(1.30, 1.37, y));
        const rBridge = lerp(sk.r, Math.max(sk.r, bustSk.r * lerp(0.90, 0.96, cosT)), 0.62 * underBustW);
        const frontFlatW = cosT > 0.65 && y >= 1.20 && y <= 1.38
          ? smoothstepRange(0.65, 0.96, cosT) * smoothstepRange(1.20, 1.27, y) * (1 - smoothstepRange(1.34, 1.40, y))
          : 0;
        const rBustSide = samplePolarTableAt(contourSkin, y, 0.65).r;
        const bridged = Math.max(rBridge, lerp(rBridge, rBustSide + 0.006, 0.55 * frontFlatW));
        rBody = bridged + (opts.tailoredEase ?? 0.008);
      }
      x = lerp(x, rBody * sinT, tailW);
      z = lerp(z, sk.cz + rBody * cosT, tailW);
    }
    let ry = y;
    // Subtle anatomical trapezius-to-shoulder slope (no boxy square pads)
    if (y >= 1.385 && y <= 1.428 && !opts.noShoulderLift) {
      const lat = clamp((Math.abs(x) - 0.07) / Math.max(0.04, w - 0.07), 0, 1);
      const liftCap = y < 1.41 ? 0.002 : 0.000;
      ry += liftCap * lat;
    }
    // Organic asymmetric fabric tension & gravity folds (strictly >= 0 so anatomical clearances never tighten)
    let foldAo = 0;
    let foldWaveOut = 0;
    if (opts.clothDrape) {
      const fAmp = opts.clothDrape === "loose" ? 1.32 : 1.0;
      const wFront =
        0.5 +
        0.34 * Math.sin(y * 42.0 + sinT * 3.1 + 0.45) +
        0.16 * Math.cos(y * 66.0 - sinT * 2.2 + 1.15);
      const wBack =
        0.5 +
        0.36 * Math.sin(y * 38.0 - sinT * 3.0 - 0.75) +
        0.14 * Math.cos(y * 60.0 + sinT * 2.4);
      const waistWave = clamp(lerp(wBack, wFront, smoothstepRange(-0.22, 0.22, cosT)), 0, 1);
      foldWaveOut = waistWave - 0.5;

      // 1) Oblique waist compression ripples across lower torso (y ~ 0.90..1.12)
      const waistBand = Math.exp(-Math.pow((y - 1.01) / 0.095, 2));
      const waistFold = 0.0038 * waistBand * waistWave;
      // 2) Subtle diagonal chest-armpit tension crease radiating from underarm toward bust
      const armTensionBand = Math.exp(-Math.pow((y - 1.275) / 0.068, 2)) * smoothstepRange(0.24, 0.86, Math.abs(sinT)) * (cosT > -0.35 ? 1 : 0.38);
      const armWave = 0.5 + 0.5 * Math.cos((y - 1.23) * 44.0 - Math.abs(sinT) * 4.4 + 0.55 * Math.sign(sinT || 1));
      const armTensionFold = 0.0026 * armTensionBand * armWave;
      // 3) Soft asymmetric gravity drape flutes hanging near lower hem (y < 0.99)
      const hemFluteBand = smoothstepRange(1.01, 0.855, y);
      const hemWave = 0.5 + 0.5 * Math.cos(6.0 * t + 0.8 + y * 6.5 + 0.4 * Math.sin(t * 2.0));
      const hemFlute = 0.0038 * hemFluteBand * hemWave;
      const dr = (waistFold + armTensionFold + hemFlute) * fAmp;
      x += dr * sinT;
      z += dr * cosT;

      foldAo += waistBand * 0.072 * (1 - waistWave);
      foldAo += armTensionBand * 0.036 * (1 - armWave);
      foldAo += hemFluteBand * 0.032 * (1 - hemWave);
    }
    // Optional elastic/pleated trouser & shorts waistband gather relief (y = 0.985..1.04)
    if (opts.waistGather && y >= 0.982 && y <= 1.042) {
      const gBand = Math.sin(clamp((y - 0.982) / 0.060, 0, 1) * Math.PI);
      const bandRim = 0.0014 * gBand;
      const pWave = 0.5 + 0.5 * Math.cos(24.0 * t);
      const pleat = 0.0011 * gBand * pWave;
      x += (bandRim + pleat) * sinT;
      z += (bandRim + pleat) * cosT;
      foldAo += gBand * 0.045 * (1 - pWave);
    }
    // Subtle ribbed hem bead right at garment bottom edge
    if (opts.hemBead) {
      x += 0.0014 * sinT;
      z += 0.0014 * cosT;
    }
    // Optional neckline scoop at front center
    if (opts.neckScoop && y > opts.neckStart) {
      const frontScoop = Math.max(0, cosT);
      const backScoop = Math.max(0, -cosT) * 0.28;
      ry -= opts.neckScoop * Math.pow(frontScoop, 1.4) + opts.neckScoop * backScoop;
    }
    // Optional smooth front placket relief & subtle edge shadow running cleanly down to the lower hem
    if (opts.frontPlacket && cosT > 0.91 && y >= (opts.placketMinY ?? 0.82)) {
      const pW = clamp((cosT - 0.93) / 0.06, 0, 1);
      z += 0.0022 * pW * pW * (3 - 2 * pW);
      const seamEdge = Math.exp(-Math.pow((cosT - 0.942) / 0.012, 2));
      foldAo += 0.035 * seamEdge;
    }
    // Optional gentle shirttail U-hem curve (smooth arch up at hip side seams, rounded front)
    if (opts.hemCurve) {
      ry += opts.hemCurve * (Math.pow(Math.abs(sinT), 2.1) * 1.28 - Math.pow(Math.abs(cosT), 1.4) * 0.52);
    }
    if (opts.kangarooPocket && cosT > 0.55 && y >= 0.92 && y <= 1.07) {
      const pArch = Math.sin(((y - 0.92) / 0.15) * Math.PI);
      z += 0.009 * pArch;
      const pocketSeam = Math.exp(-Math.pow(Math.abs(cosT - 0.62) / 0.04, 2)) * pArch;
      foldAo += 0.045 * pocketSeam;
    }
    // Tailored blazer/jacket lapel ridge lines converging from shoulders toward center button closure
    if (opts.jacketLapel && cosT > 0.72 && y >= 1.13 && y <= 1.425) {
      const f = clamp((y - 1.13) / (1.42 - 1.13), 0, 1);
      const lxTarget = lerp(0.014, 0.064, Math.pow(f, 0.85));
      const dLapel = Math.abs(Math.abs(x) - lxTarget);
      if (dLapel < 0.032) {
        const edge = 1 - dLapel / 0.032;
        z += 0.0055 * edge * Math.sin(clamp(f * Math.PI, 0.1, Math.PI - 0.1));
        foldAo += 0.038 * (1 - edge) * edge;
      }
    }
    // Subtle side-seam cavity crease on fitted garments
    const sideSeamDist = Math.abs(cosT);
    if (opts.clothDrape && sideSeamDist < 0.14) {
      foldAo += 0.022 * (1 - sideSeamDist / 0.14);
    }
    // Optional inward hem lip
    if (opts.tuckIn) {
      x *= opts.tuckIn;
      z = cz + (z - cz) * opts.tuckIn;
    } else {
      if (opts.sleevelessSideClamp) {
        x = clampSleevelessSideX(x, ry, cosT, sinT, opts.clampSkinBody === "female");
      }
      if (opts.clampSkinBody && (!opts.sleevelessSideClamp || Math.abs(sinT) <= 0.72)) {
        [x, z] = clampVertexOutsideBodySkin(
          x,
          ry,
          z,
          cosT,
          opts.clampSkinBody,
          opts.minSkinClearance ?? 0.0045,
          Boolean(opts.torsoOnlyTable)
        );
      }
    }
    const isFront = cosT >= 0;
    const hemBaseY = opts.hemBaseY ?? 0.85;
    const hemDistCm = Math.max(0, (ry - hemBaseY) * 100.0);
    const hemAo = opts.clothDrape ? Math.exp(-Math.pow((hemDistCm - 1.6) / 0.30, 2)) * 0.018 : 0;
    const shade = opts.softShade
      ? clamp(1.0 - foldAo * 0.28 - hemAo * 0.35, 0.96, 1.0)
      : clamp(1.0 - foldAo - hemAo, 0.84, 1.0);
    ring.push({
      x,
      y: ry,
      z,
      uFront: isFront ? 0.25 : 0.75,
      uBack: isFront ? 0.25 : 0.75,
      vPhoto: 0.5,
      shade,
      circumference: circ,
      uFab: (j / N) * circ,
      vFab: ry,
      stitch: [0.0, hemDistCm, (j / N) * circ, foldWaveOut],
    });
  }
  return ring;
}

function addTubeLimb(builder, ctrl, yStart, yEnd, side, easeRx, easeRz, N = 36, extraFlareBottom = 0, topEaseFactor = 1.0, opts = {}) {
  // Always build rows bottom-up (y increasing) so ring winding produces outward normals
  const yLo = Math.min(yStart, yEnd);
  const yHi = Math.max(yStart, yEnd);
  const steps = 18;
  const rows = [];
  for (let r = 0; r <= steps; r++) {
    const f = r / steps; // 0 = bottom cuff, 1 = top hip/shoulder
    const y = lerp(yLo, yHi, f);
    const s = samplePolyline(ctrl, y);
    const flare = extraFlareBottom * Math.pow(1 - f, 1.4);
    const topBlend = f > 0.72 ? smoothstepRange(0.72, 1.0, f) : 0;
    const easeMult = lerp(1.0, topEaseFactor, topBlend);
    const rxBase = s.rx + easeRx * easeMult + flare;
    const rzBase = s.rz + easeRz * easeMult + flare;
    const circ = 2 * Math.PI * ((rxBase + rzBase) * 0.5);
    const ring = [];
    for (let j = 0; j < N; j++) {
      const t = (2 * Math.PI * j) / N;
      const sinT = Math.sin(t);
      const cosT = Math.cos(t);
      let dr = 0;
      let foldAo = 0;
      let legWave = 0;
      if (!opts.noFolds) {
        // Vertical cloth drape flute & knee/thigh crease folds (strictly >= 0 outward)
        const kneeEnv = y > 0.30 && y < 0.52 ? Math.exp(-Math.pow((y - 0.40) / 0.055, 2)) : 0;
        const kneeWave = 0.5 + 0.5 * Math.cos(y * 74.0 - cosT * 2.1 + 0.5 * side);
        const kneeFold = 0.0026 * kneeEnv * kneeWave;
        const thighEnv = y > 0.65 && y < 0.82 ? Math.exp(-Math.pow((y - 0.74) / 0.048, 2)) : 0;
        const thighWave = 0.5 + 0.5 * Math.sin(y * 62.0 + sinT * 2.5);
        const thighWhisker = 0.0018 * thighEnv * thighWave;
        const fluteWave = 0.5 + 0.5 * Math.cos(4.0 * t + y * 9.0 + 0.4 * side);
        const drapeFlute = 0.0022 * smoothstepRange(0.78, 0.42, y) * fluteWave;
        const hemLip = r === 0 ? 0.0012 : 0;
        dr = kneeFold + thighWhisker + drapeFlute + hemLip;
        legWave = kneeWave - 0.5;
        foldAo =
          kneeEnv * 0.065 * (1 - kneeWave) +
          thighEnv * 0.042 * (1 - thighWave) +
          smoothstepRange(0.78, 0.42, y) * 0.025 * (1 - fluteWave);
      }
      // Subtle outer-seam & inner-inseam felled ridge AO
      const seamBand = Math.exp(-Math.pow(cosT / 0.14, 2));
      foldAo += 0.022 * seamBand;
      const distCm = Math.max(0, (y - yLo) * 100.0);
      const hemAo = Math.exp(-Math.pow((distCm - 1.5) / 0.28, 2)) * 0.018;
      const shade = clamp(1.0 - foldAo - hemAo, 0.85, 1.0);
      const x = side * s.x + (rxBase + dr) * sinT;
      const z = s.z + (rzBase + dr) * cosT;
      const isFront = cosT >= 0;
      ring.push({
        x,
        y,
        z,
        uFront: isFront ? 0.25 : 0.75,
        uBack: isFront ? 0.25 : 0.75,
        vPhoto: 0.5,
        shade,
        circumference: circ,
        uFab: (j / N) * circ,
        vFab: y,
        stitch: [0.0, distCm, (j / N) * circ, legWave],
      });
    }
    rows.push(ring);
  }
  const cuffInner = makeTurnedRing(rows[0], -0.0042, +0.012);
  const cuffLip = makeTurnedRing(rows[0], -0.0014, -0.001);
  rows.unshift(cuffInner, cuffLip);
  builder.addPanelGrid(rows, true, 0.55, 0);
}

function addSetInTshirtSleeve(builder, side, yCuff = 1.192, N = 40, bodyStyle = "male") {
  // Tilted set-in short sleeve anchored smoothly inside torso armscye without gaps or chest shoulder-pad shelves
  const isFemale = bodyStyle === "female";
  const steps = 16;
  const rows = [];
  for (let r = 0; r <= steps; r++) {
    const f = r / steps; // 0 = bicep cuff, 1 = armscye seam tucked cleanly inside shoulder slope
    const circApprox = 2 * Math.PI * (isFemale ? 0.055 : 0.062);
    const ring = [];
    for (let j = 0; j < N; j++) {
      const t = (2 * Math.PI * j) / N;
      const sinT = Math.sin(t);
      const cosT = Math.cos(t);
      const outW = side * sinT; // +1 = outer bicep/deltoid, -1 = medial armpit/chest

      // Seam tilts smoothly from underarm base through chest wall and tucks flush inside shoulder
      const ySeam = (isFemale ? 1.368 : 1.366) + (isFemale ? 0.044 : 0.042) * outW;
      const yCuffTilt = yCuff + (isFemale ? 0.015 : 0.008) * outW;
      const fCurve = Math.pow(f, 0.90);
      const y = lerp(yCuffTilt, ySeam, fCurve);

      // Tailored deltoid/bicep sleeve curve hugging Female arms cleanly into shoulder slope
      const xOuter = isFemale
        ? (f < 0.65
            ? lerp(0.230, 0.232, smoothstepArm(0.0, 0.65, f))
            : f < 0.88
              ? lerp(0.232, 0.222, smoothstepArm(0.65, 0.88, f))
              : lerp(0.222, 0.205, smoothstepArm(0.88, 1.00, f)))
        : (f < 0.68
            ? lerp(0.251, 0.246, smoothstepArm(0.0, 0.68, f))
            : f < 0.88
              ? lerp(0.246, 0.232, smoothstepArm(0.68, 0.88, f))
              : lerp(0.232, 0.210, smoothstepArm(0.88, 1.00, f)));
      const xInner = isFemale
        ? lerp(0.149, 0.138, smoothstepArm(0.0, 1.0, f))
        : lerp(0.150, 0.140, smoothstepArm(0.0, 1.0, f));
      const cxOut = 0.5 * (xOuter + xInner);
      const rxBase = 0.5 * (xOuter - xInner);

      // Sleek sculpted shoulder depth tapering smoothly into torso armscye without boxy puffiness
      const cz = isFemale
        ? lerp(-0.022, -0.010, smoothstepArm(0.0, 0.85, f))
        : lerp(-0.027, -0.011, smoothstepArm(0.0, 0.85, f));
      const rzOut = isFemale
        ? lerp(0.062, 0.082, smoothstepArm(0.10, 0.72, f)) * lerp(1.0, 0.84, smoothstepArm(0.84, 1.0, f))
        : lerp(0.073, 0.091, smoothstepArm(0.12, 0.68, f)) * lerp(1.0, 0.78, smoothstepArm(0.82, 1.0, f));
      const medialTuck = outW < -0.05 && cosT > -0.20 ? lerp(0.84, 1.0, smoothstepArm(-0.75, -0.05, outW)) : 1.0;
      const rzBase = rzOut * lerp(1.0, medialTuck, smoothstepArm(0.76, 1.0, f));

      // Natural oblique armpit/bicep folds + subtle crevice shading (no dark artificial shoulder rings)
      const pitWave = outW < 0.25 ? (0.5 + 0.5 * Math.cos(t * 3.5 + y * 28.0)) : 0.5;
      const pitFold = outW < 0.25 ? 0.0014 * smoothstepArm(0.20, 0.95, f) * pitWave : 0;
      const drapeFold = (1 - f) * 0.0010 * (0.5 + 0.5 * Math.sin(y * 24.0 + t * 2.0 * side));
      const dr = pitFold + drapeFold;
      const sleeveAo = 1.0 - (outW < -0.20 ? 0.016 * smoothstepArm(0.25, 0.90, f) * (1 - pitWave) : 0);

      const x = side * cxOut + (rxBase + dr) * sinT;
      const z = cz + (rzBase + dr) * cosT;
      const isFront = cosT >= 0;
      ring.push({
        x,
        y,
        z,
        uFront: isFront ? 0.25 : 0.75,
        uBack: isFront ? 0.25 : 0.75,
        vPhoto: 0.5,
        shade: sleeveAo,
        seamBlend: smoothstepArm(0.62, 1.00, f),
        circumference: circApprox,
        uFab: (j / N) * circApprox,
        vFab: y,
      });
    }
    rows.push(ring);
  }
  const cuffInner = makeTurnedRing(rows[0], -0.0018, +0.014, 0, isFemale ? 0.82 : 0.65);
  const cuffLip = makeTurnedRing(rows[0], -0.0008, -0.0006, 0, isFemale ? 0.94 : 0.85);
  rows.unshift(cuffInner, cuffLip);
  builder.addPanelGrid(rows, true, 0.55, 1);
}

function addUpperSleeve(builder, side, yTop, yEnd, easeR, cuffWidth = 0, N = 36, opts = {}) {
  const isFemale = opts.bodyStyle === "female";
  const measArmTab = isFemale
    ? FEMALE_ARM_TABLE
    : opts.bodyStyle === "male"
      ? MALE_ARM_TABLE
      : null;

  // Tailored set-in sleeve (shirts / jackets): hugs measured arm contours cleanly without
  // bloated AVATAR_ARM_L shoulder-pad barrels, sloping smoothly into the torso armscye.
  if (opts.tailoredShoulder && measArmTab) {
    const yLo = Math.min(yTop, yEnd);
    const steps = 20;
    const armPExp = 2 / 2.45;
    const isLongCuff = yLo < 1.05;
    const rows = [];
    for (let r = 0; r <= steps; r++) {
      const f = r / steps; // 0 = wrist/cuff, 1 = shoulder armscye seam
      const ring = [];
      for (let j = 0; j < N; j++) {
        const t = (2 * Math.PI * j) / N;
        const sinT = Math.sin(t);
        const cosT = Math.cos(t);
        const outW = side * sinT; // +1 outer deltoid/forearm, -1 medial armpit/inner arm

        // Tilt shoulder armscye smoothly from underarm (~1.326) up to armhole crown (~1.416)
        // hugging the deltoid closely with zero shoulder-pad puffs or horns.
        const ySeam = (isFemale ? 1.326 : 1.324) + (isFemale ? 0.090 : 0.088) * Math.pow(Math.max(0, 0.5 + 0.5 * outW), 0.72);
        const yCuffTilt = yLo + (isLongCuff ? 0.0 : 0.006 * outW);
        const y = lerp(yCuffTilt, ySeam, Math.pow(f, 0.94));

        const arm = sampleArmTableAt(measArmTab, clamp(y, 0.87, 1.41));
        const cx = arm.cx;
        const cz = arm.cz;

        // Tailored relaxed Oxford forearm & fitted wrist cuff (avoids skin-tight latex tubes)
        const tubeBlend = isLongCuff ? 0.56 * (1 - smoothstepArm(0.66, 0.96, f)) : 0;
        const smoothRx = isFemale ? lerp(arm.rx, 0.041, tubeBlend) : lerp(arm.rx, 0.049, tubeBlend);
        const smoothRz = isFemale ? lerp(arm.rz, 0.048, tubeBlend) : lerp(arm.rz, 0.056, tubeBlend);
        const forearmRelax = isLongCuff ? Math.sin(clamp((f - 0.08) / 0.78, 0, 1) * Math.PI) * (isFemale ? 0.0045 : 0.0040) : 0;
        const baseEase = isLongCuff
          ? lerp(Math.min(easeR, isFemale ? 0.0085 : 0.0105), Math.min(easeR, isFemale ? 0.0145 : 0.0160), smoothstepArm(0.14, 0.72, f)) + forearmRelax
          : Math.min(easeR, isFemale ? 0.0095 : 0.0115);
        const cuffBandRaise = isLongCuff && (y - yLo) < 0.056
          ? 0.0018 * Math.sin(clamp((y - yLo) / 0.056, 0, 1) * Math.PI)
          : 0;
        const shoulderPinch = f > 0.80 ? smoothstepArm(0.80, 1.0, f) * (isFemale ? 0.0045 : 0.0040) : 0;
        const rx = Math.max(arm.rx + 0.0055, smoothRx + baseEase * 0.85 - shoulderPinch) + cuffBandRaise;
        const rz = Math.max(arm.rz + 0.0055, smoothRz + baseEase * 0.85 - shoulderPinch * 0.6) + cuffBandRaise;

        const elbowEnv = isLongCuff && y > 0.96 && y < 1.24 ? Math.exp(-Math.pow((y - 1.10) / 0.075, 2)) : 0;
        const elbowWave = 0.5 + 0.5 * Math.cos(y * 54.0 - cosT * 2.0 + 0.4 * side);
        const drapeWave = isLongCuff ? 0.5 + 0.5 * Math.cos(3.0 * t + y * 9.0 + 0.5 * side) : 0.5;
        const dr = elbowEnv * 0.0015 * elbowWave + (isLongCuff ? Math.sin(clamp(f, 0, 1) * Math.PI) * 0.0018 * drapeWave : 0);
        const cuffSeamAo = isLongCuff && (y - yLo) < 0.064
          ? Math.exp(-Math.pow((y - yLo - 0.058) / 0.0055, 2)) * 0.040
          : 0;
        const seamAo = outW < -0.15 ? 0.012 * smoothstepArm(0.28, 0.90, f) : 0;
        const foldAo = elbowEnv * 0.024 * (1 - elbowWave) + cuffSeamAo + seamAo;
        const shade = clamp(1.0 - foldAo, 0.94, 1.0);

        const x = side * cx + (rx + dr) * sgnPow(sinT, armPExp);
        const z = cz + (rz + dr) * sgnPow(cosT, armPExp);
        const circ = 2 * Math.PI * ((rx + rz) * 0.5);
        const isFront = cosT >= 0;
        const sleeveDistCm = Math.max(0, (y - yLo) * 100.0);
        const armSeamCm = Math.max(0, (1.0 - f) * 28.0);
        ring.push({
          x,
          y,
          z,
          uFront: isFront ? 0.25 : 0.75,
          uBack: isFront ? 0.25 : 0.75,
          vPhoto: 0.5,
          shade,
          seamBlend: smoothstepArm(0.58, 1.0, f),
          circumference: circ,
          uFab: (j / N) * circ,
          vFab: y,
          stitch: [1.0, sleeveDistCm, armSeamCm, (j / N) * circ],
        });
      }
      rows.push(ring);
    }
    const cuffInner = makeTurnedRing(rows[0], -0.0032, +0.010, 0, 0.78);
    const cuffLip = makeTurnedRing(rows[0], -0.0012, -0.0008, 0, 0.92);
    rows.unshift(cuffInner, cuffLip);
    // Sleek natural set-in shoulder cap skimming acromion & deltoid cleanly (no ballooned pads)
    const topArm = sampleArmTableAt(measArmTab, 1.385);
    const capArmSpecs = [
      { y: isFemale ? 1.422 : 1.420, dxIn: 0.014, scale: 0.86, zScale: 0.84 },
      { y: isFemale ? 1.427 : 1.425, dxIn: 0.025, scale: 0.72, zScale: 0.70 },
      { y: isFemale ? 1.431 : 1.430, dxIn: 0.040, scale: 0.54, zScale: 0.52 },
      { y: isFemale ? 1.435 : 1.435, dxIn: 0.058, scale: 0.34, zScale: 0.34 },
    ];
    for (const cs of capArmSpecs) {
      const capY = cs.y;
      const capCx = topArm.cx - cs.dxIn;
      const rx = (topArm.rx + 0.0045) * cs.scale;
      const rz = (topArm.rz + 0.0045) * cs.zScale;
      const circ = 2 * Math.PI * ((rx + rz) * 0.5);
      const capRing = [];
      for (let j = 0; j < N; j++) {
        const t = (2 * Math.PI * j) / N;
        const sinT = Math.sin(t);
        const cosT = Math.cos(t);
        const isFront = cosT >= 0;
        const outW = side * sinT;
        const px = side * capCx + rx * sinT;
        const py = capY - 0.005 * Math.pow(Math.max(0, outW), 1.15);
        capRing.push({
          x: px,
          y: py,
          z: topArm.cz + rz * cosT,
          uFront: isFront ? 0.25 : 0.75,
          uBack: isFront ? 0.25 : 0.75,
          vPhoto: 0.5,
          seamBlend: 0.96,
          circumference: circ,
          uFab: (j / N) * circ,
          vFab: py,
        });
      }
      rows.push(capRing);
    }
    builder.addPanelGrid(rows, true, 0.55, 1);
    return;
  }

  // Build bottom-up (yEnd -> yTop + domed cap covering avatar.arms ARM[0] sphere at x=0.15, y=1.375, r=0.054)
  const yLo = Math.min(yTop, yEnd);
  const yHi = Math.max(yTop, yEnd);
  const steps = 18;
  const rows = [];
  for (let r = 0; r <= steps; r++) {
    const f = r / steps; // 0 = cuff, 1 = shoulder cap join
    const y = lerp(yLo, yHi, f);
    const isShortSleeve = yLo > 1.15;
    const sRaw = samplePolyline(AVATAR_ARM_L, Math.min(1.375, y));
    let s = sRaw;
    if (isShortSleeve) {
      // Soften the y=1.33 piecewise arm-curve kink so short sleeves drape as one smooth deltoid arc
      const kW = 0.55 * Math.sin(Math.PI * smoothstepArm(0.18, 0.96, f));
      const sLo = samplePolyline(AVATAR_ARM_L, Math.max(yLo, y - 0.028));
      const sHi = samplePolyline(AVATAR_ARM_L, Math.min(1.375, y + 0.028));
      s = {
        x: lerp(sRaw.x, 0.5 * (sLo.x + sHi.x), kW),
        z: lerp(sRaw.z, 0.5 * (sLo.z + sHi.z), kW),
        rx: lerp(sRaw.rx, 0.5 * (sLo.rx + sHi.rx), kW),
        rz: lerp(sRaw.rz, 0.5 * (sLo.rz + sHi.rz), kW),
      };
    } else if (measArmTab && f < 0.88) {
      const mArm = sampleArmTableAt(measArmTab, clamp(y, 0.87, 1.40));
      const mW = 1 - smoothstepArm(0.64, 0.90, f);
      s = {
        x: lerp(sRaw.x, mArm.cx, mW),
        z: lerp(sRaw.z, mArm.cz, mW),
        rx: lerp(sRaw.rx, mArm.rx, mW),
        rz: lerp(sRaw.rz, mArm.rz, mW),
      };
    }
    const capTuck = opts.tailoredShoulder && f > 0.72 ? smoothstepArm(0.72, 1.0, f) * 0.0055 : 0;
    // Align short sleeves closer to actual Male/Female arm centers at mid/cuff height (AVATAR_ARM_L flares wide at y=1.20)
    const armInShift = isShortSleeve ? 0.015 * (1 - smoothstepArm(0.05, 0.94, f)) : 0;
    const xCenter = side * (s.x - capTuck - armInShift);
    const cuffFlare = !opts.tailoredShoulder && cuffWidth && f < 0.14 ? 0.0022 * (1 - f / 0.14) : 0;
    const armEase = isShortSleeve
      ? lerp(easeR * 0.78, Math.max(easeR, 0.022), smoothstepArm(0.35, 0.96, f))
      : easeR;
    const shoulderEase = (isShortSleeve ? 0.000 : 0.002) * smoothstepArm(0.55, 1.0, f);
    // Keep lower cuff sleek around bicep (avoid 4cm lampshade flare) while preserving deltoid shoulder clearance at y=1.375
    const cuffSlimX = isShortSleeve ? 0.005 * (1 - smoothstepArm(0.10, 0.85, f)) : 0;
    const rxBase = Math.max(0.030, s.rx + armEase + shoulderEase + cuffFlare - cuffSlimX);
    const rzBase = Math.max(0.030, s.rz + (isShortSleeve ? Math.max(armEase, 0.020) : armEase) + shoulderEase + cuffFlare);
    const circ = 2 * Math.PI * ((rxBase + rzBase) * 0.5);
    const zShift = isShortSleeve ? 0.005 * smoothstepArm(0.20, 1.0, f) : 0;
    const ring = [];
    for (let j = 0; j < N; j++) {
      const t = (2 * Math.PI * j) / N;
      const sinT = Math.sin(t);
      const cosT = Math.cos(t);
      // Natural fabric sleeve drape: elbow folds on long sleeves, gentle diagonal hang below armhole
      const elbowEnv = (yLo < 1.05 && y > 1.01 && y < 1.22) ? Math.exp(-Math.pow((y - 1.11) / 0.052, 2)) : 0;
      const elbowWave = 0.5 + 0.5 * Math.cos(y * 78.0 - cosT * 2.2 + 0.4 * side);
      const elbowFold = elbowEnv * 0.0026 * elbowWave;
      const hangWave = 0.5 + 0.5 * Math.sin(y * 40.0 + t * 2.0 * side);
      const drapeHang = f < 0.72 ? 0.0015 * hangWave : 0;
      const foldAo = elbowEnv * 0.058 * (1 - elbowWave) + (f < 0.72 ? 0.020 * (1 - hangWave) : 0);
      const shade = clamp(1.0 - foldAo, 0.87, 1.0);
      const dr = elbowFold + drapeHang;
      const rawX = xCenter + (rxBase + dr) * sinT;
      // Gently feather inner top armhole (|x| < 0.16, f > 0.5) inside torso plane so chest never shows a vertical shoulder-cap step
      const innerChestFeather = isShortSleeve && side * sinT < 0 ? 0.010 * smoothstepArm(0.45, 1.0, f) * smoothstepArm(-0.1, -0.9, side * sinT) : 0;
      const x = rawX;
      const z = s.z + zShift + (rzBase + dr - innerChestFeather) * cosT;
      const isFront = cosT >= 0;
      const sleeveDistCm = Math.max(0, (y - yLo) * 100.0);
      const armSeamCm = Math.max(0, (1.0 - f) * 28.0);
      ring.push({
        x,
        y,
        z,
        uFront: isFront ? 0.25 : 0.75,
        uBack: isFront ? 0.25 : 0.75,
        vPhoto: 0.5,
        shade,
        circumference: circ,
        uFab: (j / N) * circ,
        vFab: y,
        stitch: [1.0, sleeveDistCm, armSeamCm, (j / N) * circ],
      });
    }
    rows.push(ring);
  }
  const cuffInner = makeTurnedRing(rows[0], -0.0040, +0.012);
  const cuffLip = makeTurnedRing(rows[0], -0.0014, -0.001);
  rows.unshift(cuffInner, cuffLip);
  // 6-step smooth C1 shoulder cap arching naturally along deltoid-to-collar slope without padded-box overhang
  const topS = samplePolyline(AVATAR_ARM_L, 1.375);
  const isShortSleeve = yLo > 1.15;
  const capSpecs = isShortSleeve
    ? [
        { y: 1.384, dxIn: 0.001, scale: 0.985, zScale: 0.82, dzFwd: 0.004 },
        { y: 1.396, dxIn: 0.004, scale: 0.955, zScale: 0.71, dzFwd: 0.004 },
        { y: 1.411, dxIn: 0.009, scale: 0.895, zScale: 0.59, dzFwd: 0.004 },
        { y: 1.421, dxIn: 0.020, scale: 0.785, zScale: 0.47, dzFwd: 0.004 },
        { y: 1.428, dxIn: 0.039, scale: 0.585, zScale: 0.36, dzFwd: 0.004 },
        { y: 1.433, dxIn: 0.054, scale: 0.37, zScale: 0.26, dzFwd: 0.004 },
      ]
    : [
        { y: 1.384, dxIn: 0.002, scale: 0.97, zScale: 0.98 },
        { y: 1.396, dxIn: 0.005, scale: 0.94, zScale: 0.95 },
        { y: 1.409, dxIn: 0.009, scale: 0.89, zScale: 0.90 },
        { y: 1.420, dxIn: 0.020, scale: 0.78, zScale: 0.80 },
        { y: 1.428, dxIn: 0.040, scale: 0.58, zScale: 0.64 },
        { y: 1.432, dxIn: 0.054, scale: 0.37, zScale: 0.44 },
      ];
  for (const cs of capSpecs) {
    const xCenter = side * (topS.x - cs.dxIn);
    const baseCapEase = isShortSleeve
      ? Math.max(easeR, 0.022) + 0.002
      : easeR + 0.004;
    const rx = (topS.rx + baseCapEase) * cs.scale;
    const rz = (topS.rz + baseCapEase) * (cs.zScale ?? cs.scale);
    const yCap = Math.max(yHi + 0.002, cs.y);
    const circ = 2 * Math.PI * ((rx + rz) * 0.5);
    const ring = [];
    for (let j = 0; j < N; j++) {
      const t = (2 * Math.PI * j) / N;
      const isFront = Math.cos(t) >= 0;
      const px = xCenter + rx * Math.sin(t);
      const outerDrop = (isShortSleeve ? 0.0045 : 0.005) * smoothstepRange(isShortSleeve ? 0.195 : 0.200, isShortSleeve ? 0.232 : 0.234, Math.abs(px));
      const py = yCap - outerDrop;
      // Taper medial & front/back sleeve cap smoothly into torso chest plane so there is zero protruding shoulder pad edge
      const medialTuck = isShortSleeve ? lerp(0.56, 1.0, smoothstepRange(0.120, 0.185, Math.abs(px))) : 1.0;
      ring.push({
        x: px,
        y: py,
        z: topS.z + (cs.dzFwd || 0) + rz * medialTuck * Math.cos(t),
        uFront: isFront ? 0.25 : 0.75,
        uBack: isFront ? 0.25 : 0.75,
        vPhoto: 0.5,
        circumference: circ,
        uFab: (j / N) * circ,
        vFab: py,
      });
    }
    rows.push(ring);
  }
  builder.addPanelGrid(rows, true, 0.55, 1);
}

function addCollarBand(builder, yLow, yHigh, easeR, spread = 0, frontScoop = 0, opts = {}) {
  const rows = [];
  const N = 56;
  const topTaper = opts.topTaper ?? (frontScoop > 0 ? 0.006 : 0);
  const backLift = opts.backLift ?? 0;
  for (let r = 0; r <= 5; r++) {
    const f = r / 5;
    const y = lerp(yLow, yHigh, f);
    const base = sampleTorsoAt(Math.min(1.45, Math.max(1.435, y)));
    // Sleek ribbed crewneck binding hugging front/sides snugly while preserving back coverage
    const ribRoll = (frontScoop > 0 ? 0.0014 : 0.0024) * Math.sin(f * Math.PI);
    const chestSeamCone = frontScoop > 0 ? 0.012 * Math.pow(1 - f, 1.15) : 0;
    const wBase = Math.max(base.w + easeR, 0.086) + ribRoll + chestSeamCone * 0.85 + spread * f;
    const dBase = Math.max(base.d + easeR, 0.079) + ribRoll + chestSeamCone + spread * f;
    const cz = lerp(base.cz, -0.008, 0.5);
    const ring = [];
    for (let j = 0; j < N; j++) {
      const t = (2 * Math.PI * j) / N;
      const cosT = Math.cos(t);
      // Uniform collar taper so rear corners never protrude beyond the front neckline rim
      const topTaperAmt = topTaper * f;
      const w = wBase - topTaperAmt;
      const d = dBase - topTaperAmt * 0.6;
      const x = w * sgnPow(Math.sin(t), 2 / base.p);
      const zFrontSlope = frontScoop > 0 && cosT > 0 ? 0.012 * Math.pow(1 - f, 1.1) * Math.pow(cosT, 1.15) : 0;
      const z = cz + d * sgnPow(cosT, 2 / base.p) + zFrontSlope;
      const isFront = cosT >= 0;
      let yOffset = 0;
      if (opts.smoothOval) {
        yOffset = -frontScoop * cosT + backLift * (1 - cosT * cosT);
      } else {
        const scoop = frontScoop > 0 && cosT > 0 ? frontScoop * Math.pow(cosT, 1.40) : 0;
        const bRise = backLift > 0 && cosT < 0 ? backLift * Math.pow(-cosT, 1.35) : 0;
        yOffset = bRise - scoop;
      }
      ring.push({
        x,
        y: y + yOffset - (f > 0.3 && cosT > 0.3 ? spread * 0.35 * cosT : 0),
        z,
        uFront: isFront ? 0.25 : 0.75,
        uBack: isFront ? 0.25 : 0.75,
        vPhoto: 0.5,
        circumference: 0.36,
        uFab: (j / N) * 0.36,
        vFab: y,
      });
    }
    rows.push(ring);
  }
  // Fold ribbed neckline softly inward onto neck skin without jagged corner kinks
  const rimInRad = frontScoop > 0 ? -0.0085 : -0.0044;
  const rimInDy = frontScoop > 0 ? -0.009 : -0.012;
  const rimLip = makeTurnedRing(rows[rows.length - 1], -0.0036, -0.0008, 0, frontScoop > 0 ? 0.96 : 0.72);
  const rimIn = makeTurnedRing(rows[rows.length - 1], rimInRad, rimInDy, 0, frontScoop > 0 ? 0.90 : 0.22);
  rows.push(rimLip, rimIn);
  builder.addPanelGrid(rows, true, 0.55, 2);
}

function smoothstepRange(e0, e1, v) {
  const t = clamp((v - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

const smoothstepArm = smoothstepRange;

/**
 * Tailored two-piece folded spread shirt collar:
 * 1) A full 360-degree watertight neck stand hugging the base of the mannequin neck (zero hollow throat gap),
 *    dipping into a subtle center-front notch above the top button.
 * 2) Crisp folded spread collar leaves wrapping snugly around the neck stand, angled cleanly from top
 *    center button opening to tailored front points (|x| ~ 0.046..0.052, y ~ 1.397) and resting smoothly
 *    above the upper chest and back yoke without intersecting torso chord triangles or overhanging shoulders.
 */
function addSpreadCollar(builder, yBase = 1.422, yTop = 1.456, shirtChestEase = 0.008, opts = {}) {
  const N = 64;
  const cols = 64;
  const isFemale = opts.bodyStyle === "female";
  const standEase = isFemale ? 0.0035 : 0.0045;
  const neckTab = isFemale ? FEMALE_NECK_TABLE : MALE_NECK_TABLE;
  const torsoTab = isFemale ? FEMALE_TORSO_ONLY_TABLE : MALE_TORSO_ONLY_TABLE;

  // Clamp strictly against actual neck radius sideways (NEVER against outer shoulder width tk.r,
  // which blows side collar points into a wide wavy funnel), while lifting front +Z over sternum.
  const clampCollarAroundNeck = (x, y, z, t, clearance) => {
    const cosT = Math.cos(t);
    const yc = clamp(y, 1.402, 1.464);
    const nk = samplePolarTableAt(neckTab, yc, cosT);
    let outX = x;
    let outZ = z;
    const dx = outX;
    const dz = outZ - nk.cz;
    const r = Math.hypot(dx, dz) || 1e-4;
    const minNeckR = nk.r + clearance;
    if (r < minNeckR) {
      const k = minNeckR / r;
      outX = dx * k;
      outZ = nk.cz + dz * k;
    }
    if (cosT > 0.35 && Math.abs(outX) < 0.075) {
      const tk = samplePolarTableAt(torsoTab, clamp(y, 1.370, 1.448), cosT);
      const nb = clamp((y - 1.385) / (1.448 - 1.385), 0, 1);
      const rChest = tk.r + lerp(shirtChestEase, 0.0055, nb);
      const zSurf = Math.sqrt(Math.max(0, rChest * rChest - outX * outX));
      const placketBoost = cosT > 0.88 ? 0.0028 * smoothstepRange(0.88, 0.99, cosT) : 0;
      const zMin = tk.cz + zSurf + Math.max(0.0035, clearance * 0.55) + placketBoost;
      if (outZ < zMin) outZ = zMin;
    }
    return [outX, outZ];
  };

  const isOpenFrontCollar = Boolean(opts.openFront);
  // Part A: Open-front collar stand for worn button-down shirts (exposes collarbone skin),
  // or full 360-degree inner collar stand for structured jackets.
  const standRows = (isOpenFrontCollar
    ? [
        { y: yBase - 0.006, rOut: 0.000, frontDip: 0.044, sh: 0.90 },
        { y: lerp(yBase, yTop, 0.36), rOut: 0.0004, frontDip: 0.052, sh: 0.92 },
        { y: lerp(yBase, yTop, 0.72), rOut: 0.0008, frontDip: 0.060, sh: 0.94 },
        { y: yTop - 0.001, rOut: 0.0010, frontDip: 0.066, sh: 0.92 },
      ]
    : [
        { y: yBase - 0.004, rOut: 0.000, frontDip: 0.014, sh: 0.88 },
        { y: lerp(yBase, yTop, 0.36), rOut: 0.0005, frontDip: 0.015, sh: 0.90 },
        { y: lerp(yBase, yTop, 0.72), rOut: 0.0009, frontDip: 0.018, sh: 0.92 },
        { y: yTop - 0.001, rOut: 0.0011, frontDip: 0.021, sh: 0.90 },
      ]
  ).map((s) => {
    const row = [];
    const tStandStart = isOpenFrontCollar ? 0.095 * Math.PI : 0;
    const tStandEnd = 2 * Math.PI - tStandStart;
    for (let j = 0; j <= cols; j++) {
      const f = j / cols;
      const t = lerp(tStandStart, tStandEnd, f);
      const cosT = Math.cos(t);
      const ang = Math.min(t, 2 * Math.PI - t);
      const openDropW = isOpenFrontCollar
        ? 1 - smoothstepRange(tStandStart, 0.25 * Math.PI, ang)
        : Math.max(0, cosT);
      const y = s.y - s.frontDip * Math.pow(openDropW, 1.25);
      const cur = samplePolarTableAt(neckTab, clamp(y, 1.385, 1.464), cosT);
      const frontThroat = cosT > 0.3 ? 0.0038 * smoothstepRange(0.3, 0.95, cosT) : 0;
      const backThroat = cosT < -0.15 ? 0.0065 * smoothstepRange(-0.15, -0.85, cosT) : 0;
      const r = cur.r + standEase + frontThroat + backThroat + s.rOut;
      const [x, z] = clampCollarAroundNeck(r * Math.sin(t), y, cur.cz + r * cosT, t, 0.0032);
      row.push({
        x,
        y,
        z,
        uFront: 0.75,
        uBack: 0.75,
        vPhoto: 0.85,
        shade: cosT > 0.5 ? s.sh : 0.95,
        circumference: 0.36,
        uFab: f * 0.36,
        vFab: y,
      });
    }
    return row;
  });
  builder.addPanelGrid(standRows, !isOpenFrontCollar, 0.55, 2);

  // Part B: Sleek open-V spread collar leaves resting cleanly onto collarbones & upper chest
  const baseNeck = samplePolarTableAt(neckTab, 1.450, 0);
  const buildFoldRow = (frontStartRad, wCollar, dCollar, czOff, tipDrop, wingDrop, sideDrop, backDrop, clearance, archLift = 0, shadeVal = 0.98) => {
    const row = [];
    const tStart = frontStartRad;
    const tEnd = 2 * Math.PI - frontStartRad;

    for (let j = 0; j <= cols; j++) {
      const f = j / cols;
      const t = lerp(tStart, tEnd, f);
      const ang = Math.min(t, 2 * Math.PI - t);

      const wingT = clamp((ang - tStart) / (0.16 * Math.PI), 0, 1);
      const sideT = smoothstepRange(0.22 * Math.PI, 0.50 * Math.PI, ang);
      const backT = smoothstepRange(0.55 * Math.PI, 0.85 * Math.PI, ang);
      const frontDrop = lerp(tipDrop, wingDrop, Math.pow(wingT, 0.88));
      const dropFromTop = lerp(lerp(frontDrop, sideDrop, sideT), backDrop, backT);
      let y = yTop + archLift - dropFromTop;

      const xRaw = wCollar * sgnPow(Math.sin(t), 2 / 2.15);
      const zRaw = (baseNeck.cz + czOff) + dCollar * sgnPow(Math.cos(t), 2 / 2.15);

      const [x, z] = clampCollarAroundNeck(xRaw, y, zRaw, t, Math.max(0.0025, clearance));
      if (Math.abs(Math.sin(t)) > 0.45 && y < 1.442) {
        const trapFloor = lerp(1.428, 1.440, smoothstepRange(0.45, 0.92, Math.abs(Math.sin(t)))) * (isFemale ? 1.0 : 1.003);
        y = Math.max(y, trapFloor);
      }

      row.push({
        x,
        y,
        z,
        uPhoto: 0.75,
        vPhoto: 0.90,
        shade: shadeVal,
        uFab: f * 0.38,
        vFab: y,
      });
    }
    return row;
  };

  // Open V-front tailored collar points angling flat down onto upper chest without closing throat
  const leafBevel = buildFoldRow(0.140 * Math.PI, 0.082, 0.070, 0.001, 0.074, 0.032, 0.017, 0.022, 0.0032, 0.0, 0.90);
  const leafTip = buildFoldRow(0.140 * Math.PI, 0.085, 0.073, 0.001, 0.076, 0.034, 0.019, 0.024, 0.0072, 0.0, 1.00);
  const leafBlade = buildFoldRow(0.120 * Math.PI, 0.081, 0.070, 0.002, 0.056, 0.023, 0.012, 0.016, 0.0070, 0.0, 1.00);
  const leafRoll = buildFoldRow(0.102 * Math.PI, 0.075, 0.065, 0.001, 0.038, 0.012, 0.004, 0.006, 0.0052, 0.002, 0.98);
  const leafCrease = buildFoldRow(0.095 * Math.PI, 0.069, 0.060, 0.001, 0.030, 0.004, 0.000, 0.000, 0.0038, 0.001, 0.94);

  builder.addPanelGrid([leafBevel, leafTip, leafBlade, leafRoll, leafCrease], false, 0.55, 2);
}

function addHoodBack(builder) {
  // Draped pullover hood resting behind the neck (clear of head z=[-0.10..0.09])
  const rows = [];
  const N = 36;
  const specs = [
    { y: 1.41, z: -0.045, w: 0.115, d: 0.055 },
    { y: 1.44, z: -0.075, w: 0.125, d: 0.070 },
    { y: 1.49, z: -0.095, w: 0.110, d: 0.065 },
    { y: 1.54, z: -0.105, w: 0.085, d: 0.048 },
    { y: 1.57, z: -0.095, w: 0.040, d: 0.020 },
  ];
  for (const s of specs) {
    const ring = [];
    for (let j = 0; j < N; j++) {
      const t = (2 * Math.PI * j) / N;
      const x = s.w * Math.sin(t);
      const z = s.z + s.d * Math.cos(t);
      ring.push({
        x,
        y: s.y,
        z,
        uFront: 0.75,
        uBack: 0.75,
        vPhoto: 0.9,
        circumference: 0.45,
        uFab: (j / N) * 0.45,
        vFab: s.y,
      });
    }
    rows.push(ring);
  }
  builder.addPanelGrid(rows, true, 0.55, 2);
}

function addPantPelvisBridge(builder, yWaist, yCrotch, easeW, easeD, gather = true) {
  const yMid1 = Math.max(yCrotch + 0.025, 0.815);
  const yMid2 = Math.max(yMid1 + 0.025, 0.845);
  const ys = [yCrotch, yMid1, yMid2, lerp(yMid2, yWaist, 0.35), lerp(yMid2, yWaist, 0.72), yWaist];
  // Trousers/shorts hide `hips`, so tailor waistband snugly to torso_upper waist (w=0.153, d=0.102, cz=0.020 at 1.025).
  // Curve lower bridge rows upward on the lateral hip (|sinT| -> 1) cleanly onto upper leg thigh width (y=0.818)
  // so outer thighs never intersect between the pelvis bridge cone and upper leg tubes.
  const rows = ys.map((y, idx) => {
    const uHi = smoothstepRange(0.84, yWaist, y);
    const uMid = smoothstepRange(0.78, 0.92, y);
    const base = sampleTorsoAt(y);
    const targetW = y >= 0.88
      ? lerp(0.172, 0.156 + Math.min(easeW, 0.005), uHi)
      : (y >= 0.835 ? Math.max(base.w, 0.186) : lerp(0.115, 0.184, smoothstepRange(yCrotch, 0.825, y)));
    const targetD = y >= 0.86 ? lerp(0.108, 0.104 + Math.min(easeD, 0.005), uHi) : base.d;
    const targetCz = y >= 0.82 ? lerp(-0.014, 0.020, smoothstepRange(0.82, yWaist, y)) : base.cz;
    const ring = buildTorsoRing(y, easeW * (1 - uMid * 0.65), easeD * (1 - uMid * 0.65), {
      overrideW: targetW,
      overrideD: y >= 0.88 ? targetD : undefined,
      overrideCz: y >= 0.82 ? targetCz : undefined,
      tuckIn: idx === 0 ? 0.99 : 1.0,
      waistGather: gather,
    });
    if (idx <= 2) {
      // Smooth hip-to-thigh drape: tuck idx=0 cleanly inside LEG_1 below y=0.790 while keeping idx=1..2
      // full around front/back/side leg lobes so BRIDGE sheaths LEG_1 above y=0.800 without a side-flap crossing
      const latTargetY = idx === 0 ? 0.788 : idx === 1 ? 0.816 : y;
      const latTargetX = idx === 0 ? 0.189 : idx === 1 ? 0.194 : Math.max(targetW, 0.193);
      for (let j = 0; j < ring.length; j++) {
        const ang = (2 * Math.PI * j) / ring.length;
        const absSin = Math.abs(Math.sin(ang));
        const sideW = Math.pow(absSin, 1.25);
        const lobeW = smoothstepRange(0.12, 0.50, absSin);
        if (idx <= 1) {
          ring[j].y = lerp(ring[j].y, latTargetY, sideW);
        }
        if (lobeW > 0.01) {
          const quadX = latTargetX * sgnPow(Math.sin(ang), 0.76);
          ring[j].x = lerp(ring[j].x, quadX, (idx <= 1 ? 0.94 : 0.75) * lobeW);
          const thighD = lerp(idx === 0 ? 0.084 : idx === 1 ? 0.095 : 0.102, idx === 0 ? 0.093 : idx === 1 ? 0.104 : 0.108, sideW);
          ring[j].z = lerp(ring[j].z, -0.015 + thighD * Math.cos(ang), (idx <= 1 ? 0.94 : 0.70) * lobeW);
        }
      }
    }
    return ring;
  });
  // Subtle waist interior facing lip
  const waistLip = makeTurnedRing(rows[rows.length - 1], -0.0018, +0.0005);
  const waistIn = makeTurnedRing(rows[rows.length - 1], -0.0040, -0.012);
  rows.push(waistLip, waistIn);
  builder.addPanelGrid(rows, true);
}

function resolveGarmentProfile(kind, bodyStyle = "male", profile = {}) {
  const isFemale = bodyStyle === "female";
  const defaultHem = {
    tshirt: isFemale ? 0.895 : 0.880,
    shirt: isFemale ? 0.865 : 0.850,
    hoodie: 0.850,
    jacket: 0.895,
    other: 0.855,
  }[kind] ?? 0.890;
  const defaultSleeve = {
    tshirt: "short",
    dress: "short",
    other: "short",
    shirt: "long",
    hoodie: "long",
    jacket: "long",
  }[kind] ?? "none";
  const defaultNeck = {
    shirt: "collar",
    jacket: "collar",
    hoodie: "hoodie",
    tshirt: "crew",
    dress: "crew",
    other: "crew",
  }[kind] ?? "none";

  const hemStyle = profile.hemStyle && profile.hemStyle !== "auto" ? profile.hemStyle : "regular";
  let hemY = defaultHem;
  if (typeof profile.hemY === "number" && Number.isFinite(profile.hemY) && hemStyle !== "regular") {
    hemY = clamp(profile.hemY, 0.76, 1.21);
  } else if (hemStyle === "micro_crop") {
    hemY = 1.18;
  } else if (hemStyle === "crop") {
    hemY = 1.105;
  } else if (hemStyle === "waist") {
    hemY = 1.015;
  } else if (hemStyle === "long") {
    hemY = 0.785;
  }

  const sleeveStyle =
    profile.sleeveStyle && profile.sleeveStyle !== "auto"
      ? profile.sleeveStyle
      : defaultSleeve;
  const neckStyle =
    profile.neckStyle && profile.neckStyle !== "auto"
      ? profile.neckStyle
      : defaultNeck;
  const fitStyle =
    profile.fitStyle && profile.fitStyle !== "auto"
      ? profile.fitStyle
      : "regular";
  const bottomLength =
    profile.bottomLength && profile.bottomLength !== "auto"
      ? profile.bottomLength
      : kind === "dress"
        ? "default"
        : "knee";

  return {
    hemStyle,
    hemY,
    hemShape: profile.hemShape || "auto",
    sleeveStyle,
    neckStyle,
    neckDepth: clamp(profile.neckDepth ?? 0.085, 0.045, 0.16),
    neckWidth: clamp(profile.neckWidth ?? 0.34, 0.22, 0.62),
    fitStyle,
    bottomLength,
    cutoutAlpha: Boolean(profile.cutoutAlpha),
  };
}

function resolveBottomHemY(kind, bottomLength) {
  if (kind === "skirt") {
    return { mini: 0.72, knee: 0.56, midi: 0.38, maxi: 0.14 }[bottomLength] ?? 0.56;
  }
  if (kind === "shorts") {
    return bottomLength === "mini" ? 0.70 : 0.550;
  }
  if (kind === "dress") {
    return { mini: 0.68, knee: 0.54, midi: 0.40, maxi: 0.15 }[bottomLength] ?? 0.50;
  }
  return 0.50;
}

function clampSleevelessSideX(x, y, cosT, sinT, isFemale) {
  if (Math.abs(sinT) <= 0.48 || y < 1.14) return x;
  let maxX;
  if (isFemale) {
    if (y <= 1.24) maxX = lerp(0.145, 0.153, smoothstepRange(1.14, 1.24, y));
    else if (y <= 1.35) maxX = lerp(0.153, 0.154, smoothstepRange(1.24, 1.35, y));
    else maxX = lerp(0.154, 0.145, smoothstepRange(1.35, 1.438, y));
  } else {
    if (y <= 1.24) maxX = lerp(0.158, 0.167, smoothstepRange(1.10, 1.24, y));
    else if (y <= 1.36) maxX = lerp(0.167, 0.165, smoothstepRange(1.24, 1.36, y));
    else maxX = lerp(0.165, 0.155, smoothstepRange(1.36, 1.442, y));
  }
  if (cosT < 0) maxX -= 0.004 * smoothstepRange(0, -1, cosT);
  const tuckW = smoothstepRange(0.48, 0.86, Math.abs(sinT));
  const capped = Math.min(Math.abs(x), maxX);
  return Math.sign(x) * lerp(Math.abs(x), capped, tuckW);
}

function clampSleevelessShoulderZ(z, x, y, cosT, isFemale) {
  if (y < 1.355) return z;
  const ax = Math.min(0.15, Math.abs(x));
  let zFrontMax;
  let zBackMin;
  if (isFemale) {
    if (y <= 1.405) {
      const f = smoothstepRange(1.355, 1.405, y);
      zFrontMax = lerp(0.114 - 0.12 * ax, 0.068 - 0.12 * ax, f);
      zBackMin = lerp(-0.102 + 0.08 * ax, -0.095 + 0.12 * ax, f);
    } else if (y <= 1.432) {
      const f = smoothstepRange(1.405, 1.432, y);
      zFrontMax = lerp(0.068 - 0.12 * ax, 0.036 - 0.16 * ax, f);
      zBackMin = lerp(-0.095 + 0.12 * ax, -0.078 + 0.20 * ax, f);
    } else {
      const f = smoothstepRange(1.432, 1.450, y);
      zFrontMax = lerp(0.036 - 0.16 * ax, 0.016 - 0.18 * ax, f);
      zBackMin = lerp(-0.078 + 0.20 * ax, -0.062 + 0.22 * ax, f);
    }
  } else {
    if (y <= 1.405) {
      const f = smoothstepRange(1.355, 1.405, y);
      zFrontMax = lerp(0.118 - 0.14 * ax, 0.082 - 0.22 * ax, f);
      zBackMin = lerp(-0.116 + 0.08 * ax, -0.104 + 0.15 * ax, f);
    } else {
      const f = smoothstepRange(1.405, 1.448, y);
      zFrontMax = lerp(0.082 - 0.22 * ax, 0.032 - 0.24 * ax, f);
      zBackMin = lerp(-0.104 + 0.15 * ax, -0.072 + 0.20 * ax, f);
    }
  }
  const pad = 0.0040;
  if (cosT >= 0) {
    return Math.min(z, zFrontMax + pad);
  }
  return Math.max(z, zBackMin - pad);
}

function evalCutoutCarrierY(sinT, cosT, isFemaleFit) {
  // Anatomical sleeveless bodice carrier hugging collarbone -> trapezius ridge -> scapula
  // strictly at/below actual GLB shoulder height (never protruding upward as empty back wings).
  const absS = Math.abs(sinT);
  const strapEnv = smoothstepRange(0.28, 0.46, absS) * (1 - smoothstepRange(0.84, 0.98, absS));
  const yFrontNotch = isFemaleFit ? 1.396 : 1.402;
  const yBackNape = isFemaleFit ? 1.416 : 1.422;
  const centerNeckY = cosT >= 0
    ? lerp(isFemaleFit ? 1.418 : 1.424, yFrontNotch, Math.pow(cosT, 0.90))
    : lerp(isFemaleFit ? 1.418 : 1.424, yBackNape, Math.pow(-cosT, 1.05));
  const radialTap = smoothstepRange(0.38, 0.94, absS);
  const yCrest = lerp(isFemaleFit ? 1.440 : 1.445, isFemaleFit ? 1.420 : 1.424, radialTap);
  const strapFrontSlope = lerp(yCrest, isFemaleFit ? 1.410 : 1.414, Math.pow(Math.max(0, cosT), 1.35));
  const strapBackSlope = lerp(yCrest, isFemaleFit ? 1.412 : 1.416, Math.pow(Math.max(0, -cosT), 1.15));
  const strapArchY = cosT >= 0 ? strapFrontSlope : strapBackSlope;
  const yOuterShoulder = isFemaleFit ? 1.420 : 1.424;
  const outerDropY = lerp(yOuterShoulder, isFemaleFit ? 1.406 : 1.410, Math.pow(Math.abs(cosT), 1.2));
  const baseOuter = absS > 0.84 ? lerp(strapArchY, outerDropY, smoothstepRange(0.84, 0.98, absS)) : centerNeckY;
  return lerp(baseOuter, strapArchY, strapEnv);
}

function evalOpenNeckY(sinT, cosT, neckStyle, neckDepth, neckWidth, isFemaleFit) {
  const yMid = isFemaleFit ? 1.430 : 1.433;
  if (neckStyle === "strapless") {
    const frontBump = Math.max(0, cosT) * (isFemaleFit ? 0.008 : 0.004) * Math.cos(sinT * Math.PI * 1.4);
    const backDip = Math.max(0, -cosT) * 0.014;
    return (isFemaleFit ? 1.334 : 1.326) + frontBump - backDip;
  }
  if (neckStyle === "cutout_carrier") {
    return evalCutoutCarrierY(sinT, cosT, isFemaleFit);
  }
  if (neckStyle === "halter") {
    return cosT > 0.12
      ? lerp(1.295, 1.425, Math.pow(cosT, 1.40))
      : lerp(1.255, 1.295, smoothstepRange(-1.0, 0.12, cosT));
  }
  const baseCrew = yMid - 0.025 * cosT + 0.014 * (1 - cosT * cosT);
  if (!["vneck", "scoop", "square"].includes(neckStyle)) {
    return baseCrew;
  }
  // Rest shoulder straps cleanly over the anatomical collarbone/trapezius crest (~1.436 female / 1.440 male)
  // while keeping front neckline open and back high enough across upper shoulder blades.
  const yShoulderPeak = isFemaleFit ? 1.436 : 1.440;
  const yFrontCrew = isFemaleFit ? 1.406 : 1.410;
  const backDrop = clamp(neckDepth * 0.16, 0.006, 0.018);
  const yBackScoop = (isFemaleFit ? 1.432 : 1.436) - backDrop;
  const baseOpen = cosT >= 0
    ? lerp(yShoulderPeak, yFrontCrew, 0.65 * cosT * cosT + 0.35 * cosT)
    : lerp(yShoulderPeak, yBackScoop, Math.pow(-cosT, 1.15));
  const wHalf = neckStyle === "vneck"
    ? clamp(Math.max(neckWidth * 1.38, 0.44), 0.42, 0.60)
    : neckStyle === "square"
      ? clamp(Math.max(neckWidth * 1.54, 0.52), 0.50, 0.66)
      : clamp(Math.max(neckWidth * 1.62, 0.54), 0.52, 0.68);
  const absS = Math.abs(sinT);
  const uNorm = clamp(absS / wHalf, 0, 1);
  let shapeWeight = 0;
  if (cosT > 0.12 && absS < wHalf) {
    if (neckStyle === "vneck") {
      shapeWeight = Math.pow(1 - uNorm, 1.04);
    } else if (neckStyle === "square") {
      shapeWeight = 1 - smoothstepRange(0.72, 1.0, uNorm);
    } else {
      shapeWeight = Math.pow(Math.max(0, 1 - uNorm * uNorm), 0.60);
    }
    shapeWeight *= smoothstepRange(0.12, 0.42, cosT);
  }
  return baseOpen - neckDepth * shapeWeight;
}

function resolveSleeveCuffY(sleeveStyle, bodyStyle) {
  if (sleeveStyle === "sleeveless" || sleeveStyle === "none") return null;
  if (sleeveStyle === "cap") return bodyStyle === "female" ? 1.305 : 1.298;
  if (sleeveStyle === "short") return bodyStyle === "female" ? 1.234 : 1.202;
  if (sleeveStyle === "three_quarter") return 1.045;
  return 0.865;
}

function addFittedTshirtMesh(b, bodyStyle = "male", profile = {}) {
  const isFemaleFit = bodyStyle === "female";
  const yStart = profile.hemY ?? (isFemaleFit ? 0.895 : 0.880);
  const neckStyle = profile.neckStyle || "crew";
  const sleeveStyle = profile.sleeveStyle || "short";
  const fitStyle = profile.fitStyle || "regular";
  const neckDepth = profile.neckDepth ?? 0.085;
  const neckWidth = profile.neckWidth ?? 0.34;
  const isStrapless = neckStyle === "strapless";
  const isCutoutTop = Boolean(profile.cutoutAlpha) && !isStrapless;
  const isOpenNeck = isCutoutTop || ["scoop", "vneck", "square", "halter", "strapless"].includes(neckStyle);
  const isSleeveless = sleeveStyle === "sleeveless" || isStrapless;
  const useTorsoOnly = isSleeveless || isCutoutTop;
  const skinTab = useTorsoOnly
    ? (isFemaleFit ? FEMALE_TORSO_ONLY_TABLE : MALE_TORSO_ONLY_TABLE)
    : (isFemaleFit ? FEMALE_SKIN_TABLE : MALE_SKIN_TABLE);
  const neckTab = isFemaleFit ? FEMALE_NECK_TABLE : MALE_NECK_TABLE;
  const armTab = isFemaleFit ? FEMALE_ARM_TABLE : MALE_ARM_TABLE;
  const meshNeckStyle = isCutoutTop ? "cutout_carrier" : neckStyle;
  const meshNeckDepth = isCutoutTop ? 0.0 : neckDepth;

  const yShoulderJoin = isStrapless
    ? (isFemaleFit ? 1.258 : 1.264)
    : neckStyle === "halter"
      ? 1.238
      : isOpenNeck
        ? (isFemaleFit ? 1.298 : 1.304)
        : 1.365;
  const N = 64;

  const evalNeckSeamY = (cosT, sinT = 0) => {
    if (!isOpenNeck) {
      const yMid = isFemaleFit ? 1.430 : 1.433;
      return yMid - 0.027 * cosT + 0.015 * (1 - cosT * cosT);
    }
    return evalOpenNeckY(sinT, cosT, meshNeckStyle, meshNeckDepth, neckWidth, isFemaleFit);
  };

  const fitEaseMult = isSleeveless ? 0.45 : fitStyle === "fitted" ? 0.60 : fitStyle === "relaxed" ? 1.40 : 1.0;
  const relaxedPad = fitStyle === "relaxed" ? 0.0085 : 0.0;

  const sampleTorsoClothRadius = (y, sinT, cosT) => {
    const skin = samplePolarTableAt(skinTab, y, cosT);
    const chestEase = (isSleeveless ? 0.0038 : isFemaleFit ? 0.0040 : 0.0032) * (fitStyle === "fitted" ? 0.85 : 1.0) + relaxedPad;
    const waistEnv = Math.exp(-Math.pow((y - 1.095) / 0.085, 2));
    const hipEnv = smoothstepRange(isFemaleFit ? 1.02 : 1.08, yStart, y);
    const waistDrape = (isFemaleFit
      ? waistEnv * (0.0058 + 0.0052 * cosT * cosT)
      : waistEnv * 0.0048) * fitEaseMult;
    const latSq = sinT * sinT;
    const fittedHipScale = isSleeveless && !isStrapless && fitStyle === "fitted" ? 0.35 : 1.0;
    const hipEase = hipEnv * (isFemaleFit ? 0.0022 : (0.0110 + 0.0185 * latSq)) * fitEaseMult * fittedHipScale;
    const upperEase = smoothstepRange(1.32, 1.44, y) * (isFemaleFit ? -0.0005 : 0.0);
    return {
      r: skin.r + chestEase + waistDrape + hipEase + upperEase,
      cz: skin.cz,
    };
  };

  const lowerYs = makeYGrid(yStart, yShoulderJoin, Math.max(10, Math.round(22 * clamp((yShoulderJoin - yStart) / 0.47, 0.45, 1.15))));
  const rows = [];
  const foldMidY = yStart > 0.96 ? lerp(yStart, yShoulderJoin, 0.25) : 1.01;

  for (let idx = 0; idx < lowerYs.length; idx++) {
    const y = lowerYs[idx];
    const ring = [];
    const hemDistCm = (y - yStart) * 100.0;
    const waistFoldEnv = Math.exp(-Math.pow((y - foldMidY) / 0.105, 2));
    const armFoldEnv = Math.exp(-Math.pow((y - 1.27) / 0.068, 2));
    const hemWaveEnv = smoothstepRange(yStart + 0.08, yStart, y);
    let circSum = 0;

    for (let j = 0; j < N; j++) {
      const t = (2 * Math.PI * j) / N;
      const sinT = Math.sin(t);
      const cosT = Math.cos(t);
      const base = sampleTorsoClothRadius(y, sinT, cosT);

      const wFront =
        0.5 +
        0.34 * Math.sin(y * 36.0 + sinT * 3.4 + 0.5) +
        0.16 * Math.cos(y * 54.0 - sinT * 2.1 + 1.2);
      const wBack =
        0.5 +
        0.36 * Math.sin(y * 34.0 - sinT * 3.2 - 0.8) +
        0.14 * Math.cos(y * 52.0 + sinT * 2.4);
      const waistWave = clamp(lerp(wBack, wFront, smoothstepRange(-0.2, 0.2, cosT)), 0, 1);
      const waistDisp = waistFoldEnv * (isFemaleFit ? 0.0032 : 0.0036) * (waistWave - 0.42);

      const armWave = 0.5 + 0.5 * Math.cos((y - 1.22) * 34.0 - Math.abs(sinT) * 4.4 + 0.6 * Math.sign(sinT || 1));
      const armDisp = armFoldEnv * smoothstepRange(0.35, 0.90, Math.abs(sinT)) * 0.0014 * (armWave - 0.45);
      const hemWave = hemWaveEnv * 0.0012 * Math.cos(5.0 * t + 0.8 + y * 5.0);
      const hemBead = idx === 0 ? 0.0009 : 0;

      const r = base.r + waistDisp + armDisp + hemWave + hemBead;
      let x = r * sinT;
      if (isSleeveless && !isStrapless) {
        x = clampSleevelessSideX(x, y, cosT, sinT, isFemaleFit);
      }
      let z = base.cz + r * cosT;
      if (!isSleeveless || Math.abs(sinT) <= 0.72) {
        [x, z] = clampVertexOutsideBodySkin(x, y, z, cosT, bodyStyle, isFemaleFit ? 0.0040 : 0.0068, useTorsoOnly);
      }
      circSum += Math.hypot(x, z - base.cz);

      const foldAo =
        waistFoldEnv * 0.068 * (1 - waistWave) +
        armFoldEnv * smoothstepRange(0.38, 0.92, Math.abs(sinT)) * 0.024 * (1 - armWave);
      const hemAo = Math.exp(-Math.pow((hemDistCm - 1.6) / 0.25, 2)) * 0.015;
      const shade = clamp(1.0 - foldAo - hemAo, 0.88, 1.0);
      const isFront = cosT >= 0;

      ring.push({
        x,
        y,
        z,
        uFront: isFront ? 0.25 : 0.75,
        uBack: isFront ? 0.25 : 0.75,
        vPhoto: 0.5,
        shade,
        circumference: 0.92,
        uFab: (j / N) * 0.92,
        vFab: y,
        stitch: [0.0, hemDistCm, (j / N) * 0.92, waistWave - 0.5],
      });
    }
    const circAvg = (2 * Math.PI * circSum) / N;
    for (let j = 0; j < N; j++) {
      ring[j].circumference = circAvg;
      ring[j].uFab = (j / N) * circAvg;
      ring[j].stitch[2] = (j / N) * circAvg;
    }
    rows.push(ring);
  }

  // Smooth upper torso sweep converging cleanly onto crew neck OR contoured open neckline / sleeveless straps
  const upperFracs = [0.16, 0.34, 0.52, 0.68, 0.82, 0.92, 1.00];
  for (let ui = 0; ui < upperFracs.length; ui++) {
    const frac = upperFracs[ui];
    const ring = [];
    for (let j = 0; j < N; j++) {
      const t = (2 * Math.PI * j) / N;
      const sinT = Math.sin(t);
      const cosT = Math.cos(t);
      const yNeckBase = evalNeckSeamY(cosT, sinT);
      const trapExp = isOpenNeck ? 0.88 : lerp(1.0, 0.58, sinT * sinT);
      const ry = lerp(yShoulderJoin, yNeckBase, Math.pow(frac, trapExp));

      const bodySample = sampleTorsoClothRadius(ry, sinT, cosT);
      const neckSkin = isOpenNeck
        ? samplePolarTableAt(skinTab, ry, cosT)
        : samplePolarTableAt(neckTab, yNeckBase + 0.004, cosT);
      const rNeckTarget = neckSkin.r + (isCutoutTop ? 0.0038 : isFemaleFit ? 0.0032 : 0.0030);
      const neckBlend = isCutoutTop
        ? smoothstepRange(0.28, 0.92, frac)
        : isOpenNeck
          ? smoothstepRange(0.58, 1.00, frac)
          : smoothstepRange(0.76, 1.00, frac);
      let r = lerp(bodySample.r, rNeckTarget, neckBlend);
      if (frac < 0.95 || isCutoutTop) {
        const rawSkin = samplePolarTableAt(skinTab, ry, cosT);
        r = Math.max(r, rawSkin.r + (isCutoutTop && ry >= 1.39 ? 0.0036 : isFemaleFit ? 0.0034 : 0.0048));
        if (isCutoutTop && ry >= 1.39) {
          r = Math.min(r, rawSkin.r + 0.0052);
        }
      }
      const cz = lerp(bodySample.cz, neckSkin.cz, neckBlend);
      let x = r * sinT;
      if (isSleeveless && !isStrapless) {
        x = clampSleevelessSideX(x, ry, cosT, sinT, isFemaleFit);
      }
      let z = cz + r * cosT;
      if (!isSleeveless || Math.abs(sinT) <= 0.72 || (isCutoutTop && ry >= 1.39 && Math.abs(sinT) <= 0.90)) {
        [x, z] = clampVertexOutsideBodySkin(x, ry, z, cosT, bodyStyle, isCutoutTop && ry >= 1.39 ? 0.0040 : frac > 0.85 ? 0.0030 : (isFemaleFit ? 0.0038 : 0.0058), useTorsoOnly);
      }
      if (isSleeveless && !isStrapless) {
        z = clampSleevelessShoulderZ(z, x, ry, cosT, isFemaleFit);
      }

      const neckDistCm = (1.0 - frac) * 5.0;
      const seamIndent = Math.exp(-Math.pow((1.0 - frac) / 0.08, 2)) * 0.025;
      const shade = clamp(1.0 - seamIndent, 0.92, 1.0);
      const isFront = cosT >= 0;

      ring.push({
        x,
        y: ry,
        z,
        uFront: isFront ? 0.25 : 0.75,
        uBack: isFront ? 0.25 : 0.75,
        vPhoto: 0.5,
        shade,
        circumference: 0.65,
        uFab: (j / N) * 0.65,
        vFab: ry,
        stitch: [frac > 0.78 ? 2.0 : 0.0, neckDistCm, (j / N) * 0.42, 0],
      });
    }
    rows.push(ring);
  }

  // Turned 3D bottom waist hem for natural fabric thickness & folded cavity shadow
  const hemIn = makeTurnedRing(rows[0], -0.0028, +0.009, 0, 0.88);
  const hemLip = makeTurnedRing(rows[0], -0.0012, -0.0008, 0, 0.97);
  rows.unshift(hemIn, hemLip);

  if (isOpenNeck) {
    // Sleek turned inner facing directly on the open neckline (V-neck / scoop / square / strapless / halter / cutout)
    const neckTop = rows[rows.length - 1];
    const openLip = makeTurnedRing(neckTop, -0.0010, -0.0005, 0, 0.98);
    const openIn = makeTurnedRing(neckTop, -0.0018, -0.0038, 0, 0.90);
    rows.push(openLip, openIn);
    b.addPanelGrid(rows, true);
  } else {
    b.addPanelGrid(rows, true);

    // Flush welded ribbed crewneck collar hugging neck skin cleanly (0mm air gap around neck)
    const collarBaseRing = rows[rows.length - 1];
    const collarRows = [];
    const collarSteps = 5;
    const collarHeight = 0.0115;
    for (let r = 0; r <= collarSteps; r++) {
      const f = r / collarSteps;
      const ring = [];
      for (let j = 0; j < N; j++) {
        const t = (2 * Math.PI * j) / N;
        const sinT = Math.sin(t);
        const cosT = Math.cos(t);
        const yNeckBase = evalNeckSeamY(cosT, sinT);
        const y = yNeckBase + f * collarHeight;
        const basePt = collarBaseRing[j];
        const neckTop = samplePolarTableAt(neckTab, y + 0.003, cosT);
        const baseR = Math.hypot(basePt.x, basePt.z - neckTop.cz);

        const ribRoll = 0.0011 * Math.sin(f * Math.PI);
        const rimTight = f > 0.75 ? -0.0014 * smoothstepRange(0.75, 1.0, f) : 0;
        const targetR = neckTop.r + (isFemaleFit ? 0.0016 : 0.0018);
        const rCol = lerp(baseR, targetR, smoothstepRange(0.0, 0.85, f)) + ribRoll + rimTight;

        const x = rCol * sinT;
        const z = neckTop.cz + rCol * cosT;
        const shade = f === 0 ? 0.94 : lerp(0.985, 0.955, f);
        const isFront = cosT >= 0;

        ring.push({
          x,
          y,
          z,
          uFront: isFront ? 0.25 : 0.75,
          uBack: isFront ? 0.25 : 0.75,
          vPhoto: 0.5,
          shade,
          circumference: 0.36,
          uFab: (j / N) * 0.36,
          vFab: y,
          stitch: [2.0, f * 1.15, (j / N) * 0.36, 1.0],
        });
      }
      collarRows.push(ring);
    }
    const rimLip = makeTurnedRing(collarRows[collarRows.length - 1], -0.0022, -0.0005, 0, 0.94);
    const rimIn = makeTurnedRing(collarRows[collarRows.length - 1], -0.0052, -0.0055, 0, 0.28);
    collarRows.push(rimLip, rimIn);
    b.addPanelGrid(collarRows, true, 0.55, 2);
  }

  // Sleeves tuned cleanly to detected/chosen sleeveStyle ("sleeveless" produces NO sleeves!)
  const yCuffTarget = resolveSleeveCuffY(sleeveStyle, bodyStyle);
  if (yCuffTarget === null) {
    return;
  }
  if (sleeveStyle === "three_quarter" || sleeveStyle === "long") {
    addUpperSleeve(b, +1, 1.380, yCuffTarget, 0.017, 0.6, 36, { bodyStyle });
    addUpperSleeve(b, -1, 1.380, yCuffTarget, 0.017, 0.6, 36, { bodyStyle });
    return;
  }

  // Tailored slim set-in short / cap sleeves tracking real arm anatomy cleanly up into acromion/armhole seam
  const yCuff = yCuffTarget;
  const sleeveN = 40;
  const sleeveSteps = 16;
  const armPExp = 2 / 2.55;
  for (const side of [+1, -1]) {
    const sRows = [];
    for (let r = 0; r <= sleeveSteps; r++) {
      const f = r / sleeveSteps;
      const ring = [];
      for (let j = 0; j < sleeveN; j++) {
        const t = (2 * Math.PI * j) / sleeveN;
        const sinT = Math.sin(t);
        const cosT = Math.cos(t);
        const outW = side * sinT;

        const ySeam = (isFemaleFit ? 1.326 : 1.324) + 0.096 * Math.pow(Math.max(0, 0.5 + 0.5 * outW), 0.65);
        const yCuffTilt = yCuff + (isFemaleFit ? 0.010 : 0.006) * outW;
        const y = lerp(yCuffTilt, ySeam, Math.pow(f, 0.92));

        const arm = sampleArmTableAt(armTab, y);
        const seamPull = smoothstepRange(0.92, 1.00, f);
        const cx = lerp(arm.cx, isFemaleFit ? 0.162 : 0.172, seamPull * 0.95);
        const cz = lerp(arm.cz, isFemaleFit ? -0.008 : -0.007, seamPull * 0.80);

        const armEaseR = isFemaleFit ? lerp(0.0068, 0.0082, f) : lerp(0.0115, 0.0145, f);
        const armEaseZ = isFemaleFit ? lerp(0.0070, 0.0095, f) : lerp(0.0130, 0.0165, f);
        const deltoidCover = (isFemaleFit ? 0.0075 : 0.0085) * Math.sin(smoothstepRange(0.55, 0.96, f) * Math.PI);
        const rx = Math.max(0.020, lerp(arm.rx + armEaseR + deltoidCover, 0.019, seamPull * 0.72));
        const rz = Math.max(0.044, arm.rz + armEaseZ + deltoidCover * 0.55 * (1 - seamPull * 0.35));

        const medPull = outW < 0 ? smoothstepRange(0.78, 1.0, f) * (-outW) * (isFemaleFit ? 0.003 : 0.001) : 0;
        const medExpand = !isFemaleFit && outW < 0 ? (-outW) * 0.006 * (1 - seamPull) : 0;
        const pitWave = outW < 0.25 ? 0.5 + 0.5 * Math.cos(t * 3.5 + y * 28.0) : 0.5;
        const pitFold = outW < 0.25 ? 0.0011 * smoothstepRange(0.22, 0.92, f) * pitWave : 0;
        const drapeFold = (1 - f) * 0.0008 * (0.5 + 0.5 * Math.sin(y * 24.0 + t * 2.0 * side));

        const x = side * (cx - medPull - medExpand) + (rx + pitFold + drapeFold) * sgnPow(sinT, armPExp);
        const z = cz + (rz + pitFold + drapeFold) * sgnPow(cosT, armPExp);

        const cuffDistCm = Math.max(0, y - yCuffTilt) * 100.0;
        const seamDistCm = (1.0 - f) * 14.0;
        const sleeveAo =
          1.0 -
          (outW < -0.15 ? 0.018 * smoothstepRange(0.25, 0.90, f) * (1 - pitWave) : 0) -
          Math.exp(-Math.pow((1.0 - f) / 0.07, 2)) * 0.014;
        const isFront = cosT >= 0;

        ring.push({
          x,
          y,
          z,
          uFront: isFront ? 0.25 : 0.75,
          uBack: isFront ? 0.25 : 0.75,
          vPhoto: 0.5,
          shade: clamp(sleeveAo, 0.92, 1.0),
          seamBlend: smoothstepRange(0.68, 1.0, f),
          circumference: 0.34,
          uFab: (j / sleeveN) * 0.34,
          vFab: y,
          stitch: [1.0, cuffDistCm, seamDistCm, (j / sleeveN) * 0.34],
        });
      }
      sRows.push(ring);
    }
    const cuffIn = makeTurnedRing(sRows[0], -0.0038, +0.012);
    const cuffLip = makeTurnedRing(sRows[0], -0.0013, -0.001);
    sRows.unshift(cuffIn, cuffLip);
    b.addPanelGrid(sRows, true, 0.55, 1);
  }
}

function makeYGrid(yStart, yEnd, count) {
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(lerp(yStart, yEnd, i / (count - 1)));
  }
  return out;
}

function appendOpenNeckUpperRings(rows, yShoulderJoin, bodyStyle, prof, baseEaseW, baseEaseD, extraOpts = {}, N = 64) {
  const isFemale = bodyStyle === "female";
  const skinTab = isFemale ? FEMALE_SKIN_TABLE : MALE_SKIN_TABLE;
  const neckStyle = prof.neckStyle || "crew";
  const isStrapless = neckStyle === "strapless";
  const isCutoutTop = Boolean(prof.cutoutAlpha) && !isStrapless;
  const isSleeveless = prof.sleeveStyle === "sleeveless" || isStrapless;
  const meshNeckStyle = isCutoutTop ? "cutout_carrier" : neckStyle;
  const meshNeckDepth = isCutoutTop ? 0.0 : prof.neckDepth;
  const upperFracs = [0.16, 0.34, 0.52, 0.68, 0.82, 0.92, 1.00];

  for (let ui = 0; ui < upperFracs.length; ui++) {
    const frac = upperFracs[ui];
    const ring = [];
    for (let j = 0; j < N; j++) {
      const t = (2 * Math.PI * j) / N;
      const sinT = Math.sin(t);
      const cosT = Math.cos(t);
      const yRim = evalOpenNeckY(sinT, cosT, meshNeckStyle, meshNeckDepth, prof.neckWidth, isFemale);
      const ry = lerp(yShoulderJoin, yRim, Math.pow(frac, 0.88));

      const skin = samplePolarTableAt(skinTab, ry, cosT);
      const easeLerp = lerp(baseEaseW, isCutoutTop ? 0.0038 : 0.0028, smoothstepRange(isCutoutTop ? 0.28 : 0.55, 0.95, frac));
      let r = skin.r + easeLerp;
      if (isCutoutTop && ry >= 1.39) {
        r = clamp(r, skin.r + 0.0036, skin.r + 0.0052);
      }
      let x = r * sinT;
      if (isSleeveless && !isStrapless) {
        x = clampSleevelessSideX(x, ry, cosT, sinT, isFemale);
      }
      let z = skin.cz + r * cosT;
      if (!isSleeveless || Math.abs(sinT) <= 0.72 || (isCutoutTop && ry >= 1.39 && Math.abs(sinT) <= 0.90)) {
        [x, z] = clampVertexOutsideBodySkin(x, ry, z, cosT, bodyStyle, isCutoutTop && ry >= 1.39 ? 0.0042 : frac > 0.85 ? 0.0028 : (isFemale ? 0.0042 : 0.0068));
      }
      if (isSleeveless && !isStrapless) {
        z = clampSleevelessShoulderZ(z, x, ry, cosT, isFemale);
      }
      if (extraOpts.frontPlacket && cosT > 0.92 && frac < 0.78) {
        z += 0.0020 * smoothstepRange(0.92, 0.99, cosT);
      }
      const isFront = cosT >= 0;
      const neckDistCm = (1.0 - frac) * 5.0;
      ring.push({
        x,
        y: ry,
        z,
        uFront: isFront ? 0.25 : 0.75,
        uBack: isFront ? 0.25 : 0.75,
        vPhoto: 0.5,
        shade: clamp(1.0 - Math.exp(-Math.pow((1.0 - frac) / 0.08, 2)) * 0.024, 0.92, 1.0),
        circumference: 0.65,
        uFab: (j / N) * 0.65,
        vFab: ry,
        stitch: [frac > 0.78 ? 2.0 : 0.0, neckDistCm, (j / N) * 0.42, 0],
      });
    }
    rows.push(ring);
  }
  const topRing = rows[rows.length - 1];
  rows.push(
    makeTurnedRing(topRing, -0.0010, -0.0005, 0, 0.98),
    makeTurnedRing(topRing, -0.0018, -0.0038, 0, 0.90)
  );
}

/**
 * Generates raw typed-array geometry for one of the 11 parametric garment templates,
 * dynamically tailored by detected or user-selected garment cut profile.
 */
export function generateTemplateGeometryData(kind, options = {}) {
  const b = new MeshBuilder();
  const bodyStyle = options.bodyStyle || "male";
  const isFemale = bodyStyle === "female";
  const prof = resolveGarmentProfile(kind, bodyStyle, options.profile || {});
  const isStrapless = prof.neckStyle === "strapless";
  const isOpenNeck = (Boolean(prof.cutoutAlpha) && !isStrapless) || ["scoop", "vneck", "square", "halter", "strapless"].includes(prof.neckStyle);
  const isSleeveless = prof.sleeveStyle === "sleeveless" || isStrapless;
  const minSkinGap = isFemale ? 0.0078 : 0.0088;
  const fitEaseShift = prof.fitStyle === "fitted" ? -0.006 : prof.fitStyle === "relaxed" ? 0.0085 : 0.0;
  const openTopY = isStrapless
    ? 1.258
    : prof.neckStyle === "halter"
      ? 1.238
      : (isFemale ? 1.298 : 1.304);

  if (kind === "tshirt") {
    addFittedTshirtMesh(b, bodyStyle, prof);
  } else if (kind === "other") {
    const ease = Math.max(0.005, 0.019 + fitEaseShift);
    const yStart = prof.hemY;
    const ys = isOpenNeck
      ? makeYGrid(yStart, openTopY, Math.max(8, Math.round(14 * clamp((openTopY - yStart) / 0.48, 0.4, 1.2))))
      : [...makeYGrid(yStart, 1.385, Math.max(8, Math.round(15 * clamp((1.385 - yStart) / 0.53, 0.4, 1.2)))), 1.404, 1.420, 1.438];
    const rows = ys.map((y, idx) => {
      const base = sampleTorsoAt(y);
      const neckBlend = clamp((y - 1.385) / (1.438 - 1.385), 0, 1);
      const topEase = lerp(ease, 0.009, neckBlend);
      const shoulderW = !isOpenNeck && !isSleeveless && y > 1.39 && y < 1.43
        ? lerp(base.w + topEase, Math.max(base.w + topEase, lerp(0.180, 0.145, smoothstepRange(1.395, 1.425, y))), 0.75)
        : undefined;
      const boxW = prof.fitStyle !== "fitted" && y <= 1.25 ? Math.max(base.w + 0.014 + fitEaseShift, 0.184) : shoulderW;
      return buildTorsoRing(y, boxW !== undefined ? 0 : topEase, topEase, {
        overrideW: boxW,
        neckScoop: !isOpenNeck && idx === ys.length - 1 ? 0.018 : !isOpenNeck && idx === ys.length - 2 ? 0.006 : 0,
        neckStart: 1.38,
        clothDrape: prof.fitStyle === "relaxed" ? "loose" : "fitted",
        hemBead: idx === 0,
        hemBaseY: yStart,
        clampSkinBody: bodyStyle,
        sleevelessSideClamp: isSleeveless && !isStrapless,
        minSkinClearance: minSkinGap,
      }, 64);
    });
    const hemIn = makeTurnedRing(rows[0], -0.0046, +0.012);
    const hemLip = makeTurnedRing(rows[0], -0.0016, -0.001);
    rows.unshift(hemIn, hemLip);
    if (isOpenNeck) {
      appendOpenNeckUpperRings(rows, openTopY, bodyStyle, prof, ease, ease, {}, 64);
      b.addPanelGrid(rows, true);
    } else {
      b.addPanelGrid(rows, true);
      if (prof.neckStyle === "collar") addSpreadCollar(b, 1.428, 1.454, ease);
      else addCollarBand(b, 1.412, 1.436, 0.0085, 0, 0.013);
    }
    const yCuff = resolveSleeveCuffY(prof.sleeveStyle, bodyStyle);
    if (yCuff !== null) {
      addUpperSleeve(b, +1, 1.376, yCuff, 0.016, 1, 36, { bodyStyle });
      addUpperSleeve(b, -1, 1.376, yCuff, 0.016, 1, 36, { bodyStyle });
    }
  } else if (kind === "shirt") {
    const ease = Math.max(0.0065, (isFemale ? 0.0135 : 0.0175) + fitEaseShift);
    const yStart = prof.hemY;
    const ys = isOpenNeck
      ? makeYGrid(yStart, openTopY, Math.max(8, Math.round(14 * clamp((openTopY - yStart) / 0.48, 0.4, 1.2))))
      : [...makeYGrid(yStart, 1.362, Math.max(9, Math.round(16 * clamp((1.362 - yStart) / 0.52, 0.4, 1.2)))), 1.384, 1.404, 1.424, 1.446];
    const hemCurvAmp = prof.hemShape === "straight" ? (isFemale ? 0.004 : 0.003) : (isFemale ? 0.020 : 0.012);
    const shirtAnatomyContour = isFemale
      ? (prof.fitStyle === "fitted" ? 0.56 : prof.fitStyle === "relaxed" ? 0.20 : 0.30)
      : (prof.fitStyle === "fitted" ? 0.60 : 0.36);
    const rows = ys.map((y, idx) => {
      const hemT = clamp((Math.min(1.01, yStart + 0.14) - y) / 0.14, 0, 1);
      const hemEase = (isFemale ? 0.0075 : 0.0105) * Math.pow(hemT, 0.75);
      // Tailored woven Oxford drape skims naturally past bust & waist without corset underbust pinch
      const waistEase = (isFemale ? 0.0130 : 0.0100) * Math.exp(-Math.pow((y - 1.09) / 0.11, 2));
      const neckBlend = clamp((y - 1.362) / (1.446 - 1.362), 0, 1);
      const rEase = lerp(ease, 0.0060, neckBlend) + hemEase + waistEase;
      const hemFade = Math.pow(clamp(1 - (y - yStart) / 0.11, 0, 1), 1.45);
      const ring = buildTorsoRing(
        y,
        rEase,
        rEase,
        {
          frontPlacket: true,
          softShade: true,
          placketMinY: yStart - 0.01,
          hemBaseY: yStart,
          hemCurve: yStart <= 0.94 ? hemCurvAmp * hemFade : 0,
          neckScoop: !isOpenNeck && idx === ys.length - 1 ? 0.072 : !isOpenNeck && idx === ys.length - 2 ? 0.026 : 0,
          neckStart: 1.362,
          clothDrape: "loose",
          hemBead: idx === 0,
          clampSkinBody: bodyStyle,
          torsoOnlyTable: true,
          fullAnatomyContour: false,
          wovenChestBridge: true,
          anatomyContour: shirtAnatomyContour,
          tailoredEase: rEase,
          sleevelessSideClamp: isSleeveless && !isStrapless,
          minSkinClearance: isFemale ? 0.0072 : 0.0085,
        },
        64
      );
      // Shape upper yoke over trapezius & open V-neck collarbone cutout seamlessly
      if (!isOpenNeck && y >= 1.398) {
        const neckTabYoke = isFemale ? FEMALE_NECK_TABLE : MALE_NECK_TABLE;
        const torsoSkinTab = isFemale ? FEMALE_TORSO_ONLY_TABLE : MALE_TORSO_ONLY_TABLE;
        for (let j = 0; j < ring.length; j++) {
          const t = (2 * Math.PI * j) / ring.length;
          const sinT = Math.sin(t);
          const cosT = Math.cos(t);
          const absS = Math.abs(sinT);
          const trapLift = smoothstepRange(0.28, 0.56, absS) * (1 - 0.55 * smoothstepRange(0.60, 0.95, absS));
          if (idx === ys.length - 1) {
            const frontV = smoothstepRange(0.38, 1.0, cosT);
            const yTargetFront = (isFemale ? 1.368 : 1.374);
            const ySideBack = (isFemale ? 1.428 : 1.434) + trapLift * 0.018;
            ring[j].y = lerp(ySideBack, yTargetFront, Math.pow(frontV, 1.35));
            if (cosT < 0.45) {
              const nk = samplePolarTableAt(neckTabYoke, clamp(ring[j].y, 1.402, 1.464), cosT);
              const curR = Math.hypot(ring[j].x, ring[j].z - nk.cz);
              const minNeckR = nk.r + 0.0055;
              if (curR < minNeckR && curR > 1e-4) {
                const sc = minNeckR / curR;
                ring[j].x *= sc;
                ring[j].z = nk.cz + (ring[j].z - nk.cz) * sc;
              }
            } else {
              // Hug collarbone / upper chest smoothly at open V-neck border (zero floating throat gap or skin clip)
              const sk = samplePolarTableAt(torsoSkinTab, clamp(ring[j].y, 1.350, 1.448), cosT);
              const targetR = sk.r + 0.0075;
              ring[j].x = lerp(ring[j].x, targetR * sinT, 0.70 * frontV);
              ring[j].z = lerp(ring[j].z, sk.cz + targetR * cosT, 0.70 * frontV);
              const minR = sk.r + 0.0072;
              const curR = Math.hypot(ring[j].x, ring[j].z - sk.cz);
              if (curR < minR && curR > 1e-4) {
                const sc = minR / curR;
                ring[j].x *= sc;
                ring[j].z = sk.cz + (ring[j].z - sk.cz) * sc;
              }
            }
          } else if (idx === ys.length - 2) {
            ring[j].y += trapLift * 0.004;
          }
        }
      }
      return ring;
    });
    const hemIn = makeTurnedRing(rows[0], -0.0035, +0.010);
    const hemLip = makeTurnedRing(rows[0], -0.0012, -0.001);
    rows.unshift(hemIn, hemLip);
    if (isOpenNeck) {
      appendOpenNeckUpperRings(rows, openTopY, bodyStyle, prof, ease, ease, { frontPlacket: true }, 64);
      b.addPanelGrid(rows, true);
    } else {
      const openVFace = makeTurnedRing(rows[rows.length - 1], -0.0016, -0.0035, 0, 0.94);
      rows.push(openVFace);
      b.addPanelGrid(rows, true);
      if (prof.neckStyle === "crew") addCollarBand(b, 1.414, 1.438, 0.0085, 0, 0.012);
      else addSpreadCollar(b, isFemale ? 1.424 : 1.430, isFemale ? 1.460 : 1.466, ease, { bodyStyle, openFront: true });
    }
    const yCuff = resolveSleeveCuffY(prof.sleeveStyle, bodyStyle);
    if (yCuff !== null) {
      const sleeveEase = isFemale ? 0.0145 : 0.0160;
      addUpperSleeve(b, +1, 1.384, yCuff, sleeveEase, 1.0, 36, { tailoredShoulder: true, bodyStyle });
      addUpperSleeve(b, -1, 1.384, yCuff, sleeveEase, 1.0, 36, { tailoredShoulder: true, bodyStyle });
    }
  } else if (kind === "hoodie") {
    const ease = Math.max(0.012, 0.029 + (prof.fitStyle === "fitted" ? -0.010 : 0.0));
    const yStart = prof.hemY;
    const ys = isOpenNeck
      ? makeYGrid(yStart, openTopY, Math.max(8, Math.round(13 * clamp((openTopY - yStart) / 0.48, 0.4, 1.2))))
      : [...makeYGrid(yStart, 1.392, Math.max(8, Math.round(14 * clamp((1.392 - yStart) / 0.54, 0.4, 1.2)))), 1.422, 1.442];
    const rows = ys.map((y, idx) =>
      buildTorsoRing(y, ease, ease, {
        tuckIn: idx === 0 && !isSleeveless ? 0.995 : undefined,
        kangarooPocket: yStart <= 0.94,
        clothDrape: "loose",
        hemBead: idx === 0,
        hemBaseY: yStart,
        clampSkinBody: bodyStyle,
        sleevelessSideClamp: isSleeveless && !isStrapless,
        minSkinClearance: minSkinGap,
      }, 64)
    );
    const hemIn = makeTurnedRing(rows[0], -0.0055, +0.014);
    const hemLip = makeTurnedRing(rows[0], -0.0018, -0.001);
    rows.unshift(hemIn, hemLip);
    if (isOpenNeck) {
      appendOpenNeckUpperRings(rows, openTopY, bodyStyle, prof, ease, ease, {}, 64);
      b.addPanelGrid(rows, true);
    } else {
      b.addPanelGrid(rows, true);
      if (prof.neckStyle === "hoodie") addHoodBack(b);
      else addCollarBand(b, 1.412, 1.438, 0.009, 0, 0.012);
    }
    const yCuff = resolveSleeveCuffY(prof.sleeveStyle, bodyStyle);
    if (yCuff !== null) {
      addUpperSleeve(b, +1, 1.396, yCuff, 0.026, 0.5, 36, { bodyStyle });
      addUpperSleeve(b, -1, 1.396, yCuff, 0.026, 0.5, 36, { bodyStyle });
    }
  } else if (kind === "jacket") {
    const ease = Math.max(0.010, 0.023 + fitEaseShift);
    const yStart = prof.hemY;
    const ys = isOpenNeck
      ? makeYGrid(yStart, openTopY, Math.max(8, Math.round(13 * clamp((openTopY - yStart) / 0.48, 0.4, 1.2))))
      : [...makeYGrid(yStart, 1.392, Math.max(8, Math.round(13 * clamp((1.392 - yStart) / 0.50, 0.4, 1.2)))), 1.422, 1.442];
    const rows = ys.map((y, idx) => {
      const waistPinch = -0.004 * Math.exp(-Math.pow((y - 1.06) / 0.07, 2));
      const shoulderPad = !isSleeveless && !isStrapless && y >= 1.36 && y <= 1.425 ? 0.006 : 0;
      return buildTorsoRing(y, ease + waistPinch + shoulderPad, ease + waistPinch * 0.5, {
        frontPlacket: true,
        placketMinY: yStart + 0.015,
        jacketLapel: !isStrapless,
        neckScoop: !isOpenNeck && idx === ys.length - 1 ? 0.022 : !isOpenNeck && idx === ys.length - 2 ? 0.008 : 0,
        neckStart: 1.385,
        clothDrape: prof.fitStyle === "relaxed" ? "loose" : "fitted",
        hemBead: idx === 0,
        hemBaseY: yStart,
        clampSkinBody: bodyStyle,
        sleevelessSideClamp: isSleeveless && !isStrapless,
        minSkinClearance: minSkinGap,
      }, 64);
    });
    const hemIn = makeTurnedRing(rows[0], -0.0050, +0.012);
    const hemLip = makeTurnedRing(rows[0], -0.0016, -0.001);
    rows.unshift(hemIn, hemLip);
    if (isOpenNeck) {
      appendOpenNeckUpperRings(rows, openTopY, bodyStyle, prof, ease, ease, { frontPlacket: true }, 64);
      b.addPanelGrid(rows, true);
    } else {
      b.addPanelGrid(rows, true);
      if (prof.neckStyle === "collar") addSpreadCollar(b, isFemale ? 1.426 : 1.430, isFemale ? 1.454 : 1.458, ease, { bodyStyle });
      else addCollarBand(b, 1.412, 1.438, 0.009, 0, 0.012);
    }
    const yCuff = resolveSleeveCuffY(prof.sleeveStyle, bodyStyle);
    if (yCuff !== null) {
      addUpperSleeve(b, +1, 1.390, yCuff, 0.026, 1.2, 36, { tailoredShoulder: true, bodyStyle });
      addUpperSleeve(b, -1, 1.390, yCuff, 0.026, 1.2, 36, { tailoredShoulder: true, bodyStyle });
    }
  } else if (kind === "dress") {
    const ySkirtBot = resolveBottomHemY("dress", prof.bottomLength);
    const bodiceYs = isOpenNeck
      ? makeYGrid(1.03, openTopY, 8)
      : [...makeYGrid(1.03, 1.395, 9), 1.420, 1.438];
    const skirtSteps = prof.bottomLength === "maxi" ? 16 : prof.bottomLength === "mini" ? 8 : 10;
    const ys = [...makeYGrid(ySkirtBot, 1.00, skirtSteps), ...bodiceYs];
    const hemW = lerp(0.245, 0.345, clamp((0.68 - ySkirtBot) / (0.68 - 0.15), 0, 1));
    const hemD = lerp(0.178, 0.240, clamp((0.68 - ySkirtBot) / (0.68 - 0.15), 0, 1));
    const rows = ys.map((y, idx) => {
      if (y < 1.03) {
        const t = (1.03 - y) / (1.03 - ySkirtBot);
        const base = sampleTorsoAt(Math.max(0.83, y));
        const w = lerp(base.w + 0.016, hemW, Math.pow(t, 0.78));
        const d = lerp(base.d + 0.016, hemD, Math.pow(t, 0.78));
        const ring = buildTorsoRing(y, 0, 0, {
          overrideW: w,
          overrideD: d,
          overrideCz: lerp(base.cz, -0.010, smoothstepRange(0.0, 0.45, t)),
          overrideP: lerp(base.p, 2.1, smoothstepRange(0.0, 0.45, t)),
          hemBaseY: ySkirtBot,
        }, 64);
        const pleatScale = 0.0085 * Math.pow(t, 1.15);
        for (let j = 0; j < ring.length; j++) {
          const ang = (2 * Math.PI * j) / ring.length;
          const wave = 0.5 + 0.5 * Math.cos(7.0 * ang + 0.4 + Math.sin(t * 2.5) * 0.6);
          const flute = pleatScale * wave;
          ring[j].x += flute * Math.sin(ang);
          ring[j].z += flute * Math.cos(ang);
          ring[j].shade = clamp((ring[j].shade ?? 1.0) - Math.pow(t, 0.9) * 0.075 * (1 - wave), 0.84, 1.0);
        }
        return ring;
      }
      return buildTorsoRing(y, 0.016, 0.016, {
        neckScoop: !isOpenNeck && idx === ys.length - 1 ? 0.022 : !isOpenNeck && idx === ys.length - 2 ? 0.008 : 0,
        neckStart: 1.38,
        clothDrape: "fitted",
        hemBaseY: ySkirtBot,
        clampSkinBody: bodyStyle,
        sleevelessSideClamp: isSleeveless && !isStrapless,
        minSkinClearance: minSkinGap,
      }, 64);
    });
    const hemIn = makeTurnedRing(rows[0], -0.0050, +0.015);
    const hemLip = makeTurnedRing(rows[0], -0.0018, -0.001);
    rows.unshift(hemIn, hemLip);
    if (isOpenNeck) {
      appendOpenNeckUpperRings(rows, openTopY, bodyStyle, prof, 0.014, 0.014, {}, 64);
      b.addPanelGrid(rows, true);
    } else {
      b.addPanelGrid(rows, true);
      if (prof.neckStyle === "collar") addSpreadCollar(b, 1.424, 1.448, 0.016);
      else addCollarBand(b, 1.414, 1.440, 0.0085);
    }
    const yCuff = resolveSleeveCuffY(prof.sleeveStyle, bodyStyle);
    if (yCuff !== null) {
      addUpperSleeve(b, +1, 1.376, yCuff, 0.017, 0, 36, { bodyStyle });
      addUpperSleeve(b, -1, 1.376, yCuff, 0.017, 0, 36, { bodyStyle });
    }
  } else if (kind === "skirt") {
    const yBot = resolveBottomHemY("skirt", prof.bottomLength);
    const flareFrac = clamp((0.72 - yBot) / (0.72 - 0.14), 0, 1);
    const hemW = lerp(0.245, 0.340, flareFrac);
    const hemD = lerp(0.172, 0.232, flareFrac);
    const ys = [...makeYGrid(yBot, 0.84, prof.bottomLength === "maxi" ? 14 : 8), 0.89, 0.95, 1.00, 1.03];
    const rows = ys.map((y) => {
      const flareT = clamp((0.86 - y) / (0.86 - yBot), 0, 1);
      const base = sampleTorsoAt(Math.max(0.84, y));
      const w = lerp(base.w + 0.014, hemW, flareT);
      const d = lerp(base.d + 0.012, hemD, flareT);
      const ring = buildTorsoRing(
        y,
        0,
        0,
        {
          overrideW: w,
          overrideD: d,
          overrideCz: base.cz,
          overrideP: 2.2,
          waistGather: y >= 0.985,
          hemBaseY: yBot,
        },
        64
      );
      if (flareT > 0.02) {
        const pleatAmp = 0.009 * Math.pow(flareT, 1.1);
        for (let j = 0; j < ring.length; j++) {
          const ang = (2 * Math.PI * j) / ring.length;
          const wave = 0.5 + 0.5 * Math.cos(8.0 * ang + 0.5);
          const flute = pleatAmp * wave;
          ring[j].x += flute * Math.sin(ang);
          ring[j].z += flute * Math.cos(ang);
          ring[j].shade = clamp((ring[j].shade ?? 1.0) - Math.pow(flareT, 0.9) * 0.075 * (1 - wave), 0.84, 1.0);
        }
      }
      return ring;
    });
    const hemIn = makeTurnedRing(rows[0], -0.0050, +0.015);
    const hemLip = makeTurnedRing(rows[0], -0.0018, -0.001);
    rows.unshift(hemIn, hemLip);
    b.addPanelGrid(rows, true);
  } else if (kind === "shorts") {
    const yLegEnd = resolveBottomHemY("shorts", prof.bottomLength);
    addPantPelvisBridge(b, 1.020, Math.min(0.78, yLegEnd + 0.16), 0.012, 0.012, false);
    addTubeLimb(b, AVATAR_LEG_L, 0.835, yLegEnd, +1, 0.027, 0.027, 36, 0.010, -0.35);
    addTubeLimb(b, AVATAR_LEG_L, 0.835, yLegEnd, -1, 0.027, 0.027, 36, 0.010, -0.35);
  } else if (kind === "jeans") {
    addPantPelvisBridge(b, 1.01, 0.78, 0.011, 0.011, false);
    addTubeLimb(b, AVATAR_LEG_L, 0.835, 0.11, +1, 0.013, 0.013, 36, 0.002, 0.65);
    addTubeLimb(b, AVATAR_LEG_L, 0.835, 0.11, -1, 0.013, 0.013, 36, 0.002, 0.65);
  } else if (kind === "pants") {
    addPantPelvisBridge(b, 1.03, 0.78, 0.012, 0.012, false);
    addTubeLimb(b, AVATAR_LEG_L, 0.835, 0.11, +1, 0.020, 0.020, 36, 0.016, 0.45);
    addTubeLimb(b, AVATAR_LEG_L, 0.835, 0.11, -1, 0.020, 0.020, 36, 0.016, 0.45);
  } else if (kind === "flared_pants") {
    addPantPelvisBridge(b, 1.018, 0.785, 0.010, 0.010, false);
    for (const side of [1, -1]) {
      const yLo = 0.055;
      const yHi = 0.835;
      const steps = 28;
      const N = 36;
      const rows = [];
      for (let r = 0; r <= steps; r++) {
        const f = r / steps;
        const y = lerp(yLo, yHi, f);
        const s = samplePolyline(AVATAR_LEG_L, clamp(y, 0.10, 0.90));
        const topTuck = smoothstepRange(0.778, 0.818, y);
        const outerEase = lerp(0.0115, -0.0055, topTuck);
        const innerEase = lerp(0.0115, -0.009, topTuck);
        const flareT = y < 0.46 ? Math.pow((0.46 - y) / (0.46 - yLo), 1.30) : 0;
        const rx = s.rx + outerEase + 0.068 * flareT;
        const rz = s.rz + outerEase - 0.006 * topTuck + 0.074 * flareT;
        const circ = 2 * Math.PI * ((rx + rz) * 0.5);
        const ring = [];
        for (let j = 0; j < N; j++) {
          const t = (2 * Math.PI * j) / N;
          const sinT = Math.sin(t);
          const cosT = Math.cos(t);
          // Graceful tailored drape ripples below knee + subtle knee-back crease
          const kneeCrease = y > 0.32 && y < 0.48 ? 0.0020 * Math.exp(-Math.pow((y - 0.39) / 0.045, 2)) * (0.5 + 0.5 * Math.cos(y * 80.0)) : 0;
          const bellFluteWave = 0.5 + 0.5 * Math.cos(5.0 * t + side * 0.4);
          const bellFlute = 0.0038 * Math.pow(flareT, 1.1) * bellFluteWave;
          const tuckDelta = topTuck > 0 ? lerp(innerEase, outerEase, smoothstepRange(-0.5, 0.5, side * sinT)) - outerEase : 0;
          const x = side * s.x + (rx + tuckDelta + kneeCrease + bellFlute) * sinT;
          const z = s.z + (rz + tuckDelta * 0.5 + kneeCrease + bellFlute) * cosT;
          const isFront = cosT >= 0;
          const distCm = Math.max(0, (y - yLo) * 100.0);
          const shade = clamp(1.0 - Math.pow(flareT, 1.1) * 0.045 * (1 - bellFluteWave) - Math.exp(-Math.pow((distCm - 1.5) / 0.28, 2)) * 0.016, 0.86, 1.0);
          ring.push({
            x,
            y,
            z,
            uFront: isFront ? 0.25 : 0.75,
            uBack: isFront ? 0.25 : 0.75,
            vPhoto: 0.5,
            shade,
            circumference: circ,
            uFab: (j / N) * circ,
            vFab: y,
            stitch: [0.0, distCm, (j / N) * circ, bellFluteWave - 0.5],
          });
        }
        rows.push(ring);
      }
      const hemIn = makeTurnedRing(rows[0], -0.0046, +0.014);
      const hemLip = makeTurnedRing(rows[0], -0.0016, -0.001);
      rows.unshift(hemIn, hemLip);
      b.addPanelGrid(rows, true, 0.55, 0);
    }
  } else {
    throw new Error(`Unsupported template kind: ${kind}`);
  }

  return { ...b.build(), profile: prof };
}

/**
 * Computes clean UV projections for an existing Tripo GLB mesh (whose native UV atlas
 * is fragmented into small arbitrary charts) so uploaded clothing photos or seamless
 * fabric swatches wrap coherently onto it.
 * Non-destructive: caches original geometry/attributes so reverting restores the exact original GLB.
 */
const glbOriginalCache = new WeakMap();

export function prepareGlbForCustomTexture(root, mode = "original", options = {}) {
  const { tileScale = 2.4, texZoom = 1.0, texOffsetX = 0, texOffsetY = 0 } = options;

  root.traverse((obj) => {
    if (!obj.isMesh) return;
    if (!glbOriginalCache.has(obj)) {
      glbOriginalCache.set(obj, {
        geometry: obj.geometry,
        material: obj.material,
      });
    }
    const orig = glbOriginalCache.get(obj);

    if (mode === "original") {
      if (obj.geometry !== orig.geometry) obj.geometry = orig.geometry;
      if (obj.material !== orig.material) obj.material = orig.material;
      return;
    }

    // Build/reuse non-indexed copy so triangle seams never smear across [Front | Back] UV split
    if (!orig.projectedGeo) {
      const geo = orig.geometry.index ? orig.geometry.toNonIndexed() : orig.geometry.clone();
      geo.computeBoundingBox();
      const box = geo.boundingBox;
      const minX = box.min.x, maxX = box.max.x;
      const minY = box.min.y, maxY = box.max.y;
      const spanX = Math.max(1e-4, maxX - minX);
      const spanY = Math.max(1e-4, maxY - minY);
      const pos = geo.attributes.position.array;
      const triCount = pos.length / 9;
      const uvNorm = new Float32Array(triCount * 6);
      const uvIsFront = new Uint8Array(triCount * 3);
      const uvFabric = new Float32Array(triCount * 6);

      for (let t = 0; t < triCount; t++) {
        const b = t * 9;
        const cz = (pos[b + 2] + pos[b + 5] + pos[b + 8]) / 3;
        const isFront = cz >= 0 ? 1 : 0;

        // Triangle face normal for box-projected fabric UVs
        const abx = pos[b + 3] - pos[b], aby = pos[b + 4] - pos[b + 1], abz = pos[b + 5] - pos[b + 2];
        const acx = pos[b + 6] - pos[b], acy = pos[b + 7] - pos[b + 1], acz = pos[b + 8] - pos[b + 2];
        const nx = Math.abs(aby * acz - abz * acy);
        const nz = Math.abs(abx * acy - aby * acx);
        const useSide = nx > nz * 1.15;

        for (let v = 0; v < 3; v++) {
          const vp = b + v * 3;
          const vi = t * 3 + v;
          const up = vi * 2;
          uvIsFront[vi] = isFront;
          uvNorm[up] = clamp((pos[vp] - minX) / spanX, 0.015, 0.985);
          uvNorm[up + 1] = clamp((pos[vp + 1] - minY) / spanY, 0.015, 0.985);

          uvFabric[up] = (useSide ? pos[vp + 2] : pos[vp]) / 0.48;
          uvFabric[up + 1] = pos[vp + 1] / 0.48;
        }
      }
      geo.userData.uvNorm = uvNorm;
      geo.userData.uvIsFront = uvIsFront;
      geo.userData.uvFabric = uvFabric;
      orig.projectedGeo = geo;
    }

    const geo = orig.projectedGeo;
    const uvAttr = geo.attributes.uv;
    if (mode === "photo") {
      const norm = geo.userData.uvNorm;
      const isF = geo.userData.uvIsFront;
      for (let vi = 0; vi < isF.length; vi++) {
        const up = vi * 2;
        const uN = clamp(0.5 + (norm[up] - 0.5) / texZoom - texOffsetX * 0.35, 0.015, 0.985);
        const vN = clamp(0.5 + (norm[up + 1] - 0.5) / texZoom - texOffsetY * 0.35, 0.015, 0.985);
        uvAttr.array[up] = isF[vi] ? 0.01 + uN * 0.48 : 0.51 + (1 - uN) * 0.48;
        uvAttr.array[up + 1] = vN;
      }
    } else {
      const fab = geo.userData.uvFabric;
      const mult = tileScale / 2.4;
      for (let i = 0; i < fab.length; i++) {
        uvAttr.array[i] = fab[i] * mult;
      }
    }
    uvAttr.needsUpdate = true;
    if (obj.geometry !== geo) obj.geometry = geo;
  });
}

/**
 * Builds a Three.js Group containing a fitted parametric garment mesh.
 */
export function createParametricGarmentGroup(THREE, spec, options = {}) {
  const data = generateTemplateGeometryData(spec.templateKind, options);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(data.normals, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(data.uvPhoto), 2));
  if (data.colors) geo.setAttribute("color", new THREE.BufferAttribute(data.colors, 3));
  if (data.stitchCoords?.length) geo.setAttribute("aStitch", new THREE.BufferAttribute(data.stitchCoords, 4));
  geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geo.computeBoundingSphere();
  geo.userData.uvPhoto = data.uvPhoto;
  geo.userData.uvSmart = data.uvSmart;
  geo.userData.uvFabric = data.uvFabric;
  geo.userData.regions = data.regions;
  geo.userData.bounds = data.bounds;
  geo.userData.profile = data.profile;

  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(options.color || spec.defaultColor || "#3a3d45"),
    vertexColors: Boolean(data.colors),
    roughness: options.roughness ?? 0.85,
    metalness: options.metalness ?? 0.01,
    sheen: options.sheen ?? 0.06,
    sheenRoughness: 0.88,
    sheenColor: new THREE.Color(0xffffff),
    envMapIntensity: 0.62,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = spec.id;
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const group = new THREE.Group();
  group.name = `${spec.id}_group`;
  group.add(mesh);
  return group;
}

export function resolveAvatarHides(resolvedSpecs, garmentProfile = null, cutoutAlpha = false, targetSlot = null) {
  const hidden = new Set();
  for (const item of resolvedSpecs) {
    const spec = item.resolved || item;
    const baseHides = spec.hides || [];
    if (spec.source !== "parametric" || !baseHides.length) {
      for (const h of baseHides) hidden.add(h);
      continue;
    }
    const useProf = garmentProfile && (!targetSlot || spec.slot === targetSlot || spec.slot === "full");
    const p = resolveGarmentProfile(spec.templateKind, "female", useProf ? garmentProfile : {});
    const exposesTorso =
      p.hemY > 0.965 ||
      p.sleeveStyle === "sleeveless" ||
      p.sleeveStyle === "cap" ||
      spec.templateKind === "shirt" ||
      !["crew", "collar", "hoodie", "none"].includes(p.neckStyle) ||
      Boolean(useProf && cutoutAlpha);
    const exposesArms = p.sleeveStyle !== "long" || Boolean(useProf && cutoutAlpha);

    for (const h of baseHides) {
      if (h === "torso_upper" && exposesTorso) continue;
      if (h === "arms" && exposesArms) continue;
      hidden.add(h);
    }
  }
  return hidden;
}

export function shouldTuckBottomUnderTop(currentGarments) {
  const upper = currentGarments.find((g) => g.spec?.slot === "top" || g.spec?.slot === "full");
  if (!upper) return false;
  let hemY = null;
  upper.root?.traverse?.((o) => {
    if (o.isMesh && o.geometry?.userData?.profile?.hemY) {
      hemY = o.geometry.userData.profile.hemY;
    }
  });
  if (typeof hemY === "number" && hemY > 0.965) return false;
  return true;
}

/**
 * Switches a parametric garment group between "photo" UVs (split front/back atlas)
 * and "fabric" UVs (continuous metric repeat tiling).
 */
export function setParametricUvMode(group, mode = "photo", options = {}) {
  const tileScale = typeof options === "number" ? options : (options.tileScale ?? 2.4);
  const texZoom = typeof options === "object" ? (options.texZoom ?? 1.0) : 1.0;
  const texOffsetX = typeof options === "object" ? (options.texOffsetX ?? 0) : 0;
  const texOffsetY = typeof options === "object" ? (options.texOffsetY ?? 0) : 0;

  group.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.userData?.uvPhoto) return;
    const geo = obj.geometry;
    const uvAttr = geo.attributes.uv;
    if (mode === "fabric" && geo.userData.uvFabric) {
      const fab = geo.userData.uvFabric;
      const mult = tileScale / 2.4;
      for (let i = 0; i < fab.length; i++) {
        uvAttr.array[i] = fab[i] * mult;
      }
    } else {
      const base =
        mode === "smart" && geo.userData.uvSmart
          ? geo.userData.uvSmart
          : geo.userData.uvPhoto;
      for (let i = 0; i < base.length; i += 2) {
        const u = base[i];
        const v = base[i + 1];
        const isFront = u < 0.5;
        if (mode === "smart" && !isFront) {
          // Keep solid extracted fabric regions (sleeves, collar, back) pinned safely inside back swatch half
          uvAttr.array[i] = u;
          uvAttr.array[i + 1] = v;
        } else {
          const uNorm = isFront ? (u - 0.01) / 0.48 : 1 - (u - 0.51) / 0.48;
          const uAdj = clamp(0.5 + (uNorm - 0.5) / texZoom - texOffsetX * 0.35, 0.015, 0.985);
          const vAdj = clamp(0.5 + (v - 0.5) / texZoom - texOffsetY * 0.35, 0.015, 0.985);
          uvAttr.array[i] = isFront ? 0.01 + uAdj * 0.48 : 0.51 + (1 - uAdj) * 0.48;
          uvAttr.array[i + 1] = vAdj;
        }
      }
    }
    uvAttr.needsUpdate = true;
  });
}

/**
 * Generates a realistic cotton jersey knit / woven micro-grain DataTexture for cloth lighting.
 */
export function createWeaveNormalTexture(THREE, size = 512) {
  const data = new Uint8Array(size * size * 4);
  const hash = (ix, iy) => (((ix * 374761393 + iy * 668265263) ^ 0x5bd1e995) >>> 0) / 4294967295;
  const smoothNoise = (x, y, freq) => {
    const gx = x * freq;
    const gy = y * freq;
    const i0 = Math.floor(gx);
    const j0 = Math.floor(gy);
    const i1 = (i0 + 1) % freq;
    const j1 = (j0 + 1) % freq;
    const fx = gx - i0;
    const fy = gy - j0;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash(i0 % freq, j0 % freq);
    const b = hash(i1, j0 % freq);
    const c = hash(i0 % freq, j1);
    const d = hash(i1, j1);
    return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy - 0.5;
  };
  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const p = (y * size + x) * 4;
      // Soft isotropic cotton jersey slub + balanced interleaved yarn texture (zero horizontal scanlines)
      const hFine = (hash(x, y) - 0.5) * 0.34;
      const diag = Math.sin(2 * Math.PI * (nx * 48 + ny * 48)) * Math.cos(2 * Math.PI * (nx * 48 - ny * 48)) * 0.22;
      const slub = smoothNoise(nx, ny, 32) * 0.50 + smoothNoise(nx, ny, 96) * 0.35;
      const slubB = smoothNoise(nx + 0.37, ny + 0.19, 32) * 0.50 + smoothNoise(nx + 0.37, ny + 0.19, 96) * 0.35;
      const hx = hFine + diag + slub;
      const hy = ((hash(y * 3 + 17, x * 5 + 31) - 0.5) * 0.34) - diag * 0.85 + slubB;
      data[p] = clamp(Math.round((0.5 + hx * 0.085) * 255), 0, 255);
      data[p + 1] = clamp(Math.round((0.5 + hy * 0.085) * 255), 0, 255);
      data[p + 2] = 250;
      data[p + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.needsUpdate = true;
  return tex;
}
