import type { Component } from 'vue';

/**
 * 工具注册项。
 *
 * 约定：
 * - 每个工具一个目录，目录名与 id 一致（src/tools/<id>/）；
 * - 根组件必须默认导出，算法逻辑放在同目录的纯 TS 模块中并配套单元测试；
 * - 新增工具只需在 tools 数组中追加一项，并在 AppSidebar 中按数组顺序展示。
 */
export interface ToolDefinition {
  /** 唯一标识，用于 hash 路由（#/base），使用 kebab-case */
  readonly id: string;
  /** 侧栏与标题栏显示的名称 */
  readonly name: string;
  /** 页面顶部的一句话说明 */
  readonly description: string;
  /** 懒加载入口，返回工具根组件 */
  readonly load: () => Promise<{ default: Component }>;
}

export const tools: readonly ToolDefinition[] = [
  {
    id: 'base',
    name: '进制转换',
    description: '在 2 / 8 / 10 / 16 进制之间转换整数（支持负数与任意精度），并查看 8/16/32/64 位表示。',
    load: () => import('../tools/base/BaseConverter.vue'),
  },
  {
    id: 'timestamp',
    name: '时间戳转换',
    description: 'Unix 时间戳与本地 / UTC 时间互转。',
    load: () => import('../tools/timestamp/TimestampTool.vue'),
  },
  {
    id: 'crc',
    name: 'CRC 校验',
    description: '31 个常用 CRC 预设（4 / 5 / 7 / 8 / 12 / 16 / 24 / 32 位），也可自定义多项式、初值与反转。',
    load: () => import('../tools/crc/CrcTool.vue'),
  },
  {
    id: 'checksum',
    name: '校验和',
    description: '计算累加和、补码与反码校验。',
    load: () => import('../tools/checksum/ChecksumTool.vue'),
  },
  {
    id: 'xor',
    name: '异或校验',
    description: '计算单字节异或校验，并支持密钥循环异或。',
    load: () => import('../tools/xor/XorTool.vue'),
  },
  {
    id: 'ascii',
    name: 'ASCII 转换',
    description: 'ASCII / UTF-8 文本与十六进制字节互转，并提供 hexdump 字节视图。',
    load: () => import('../tools/ascii/AsciiTool.vue'),
  },
  {
    id: 'json',
    name: 'JSON 工具',
    description: '格式化、压缩、排序与校验 JSON。',
    load: () => import('../tools/json/JsonTool.vue'),
  },
  {
    id: 'qrcode',
    name: '二维码生成',
    description: '把文本、链接或配网信息生成为二维码，可直接保存为 PNG / SVG 图片。',
    load: () => import('../tools/qrcode/QrCodeTool.vue'),
  },
  {
    id: 'bmp',
    name: 'BMP 转换',
    description:
      '把 PNG / JPG 转为嵌入式屏幕常用的 BMP（8 / 16 / 24 / 32 位，含 RGB565、RGB555、ARGB1555、灰度、RGB332、RGB888、ARGB8888），支持文件夹批量转换。',
    load: () => import('../tools/bmp/BmpTool.vue'),
  },
  {
    id: 'image-edit',
    name: '图片编辑',
    description:
      '对 PNG / JPG / JPEG / BMP 做裁剪与缩放；裁剪框可超出原图补边（透明或纯色），保存时保持源文件格式与 BMP 头结构不变。',
    load: () => import('../tools/image-edit/ImageEditTool.vue'),
  },
  {
    id: 'bintoc',
    name: 'BIN 转 C 数组',
    description:
      '把任意文件按二进制读取并生成可编译的 C 数组源码（unsigned char / uint8_t、每行字节数、可选长度变量、.h / .c），单文件上限 20 MB，支持文件夹批量转换。',
    load: () => import('../tools/bintoc/BinToCTool.vue'),
  },
];

export function findTool(id: string): ToolDefinition | undefined {
  return tools.find((tool) => tool.id === id);
}

export const defaultTool: ToolDefinition = tools[0];
