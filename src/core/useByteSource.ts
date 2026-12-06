import { computed, type Ref } from 'vue';
import { parseHexBytes, utf8ToBytes, type DataMode } from './bytes';

export interface ByteSourceState {
  bytes: number[];
  error: string;
}

/**
 * 文本 / 十六进制输入的统一解析逻辑。
 * 供 CRC、校验和、异或等工具复用，保证错误信息与字节统计一致。
 *
 * `file` 模式由调用方自行提供字节（可能是大文件，避免在这里转成 number[]），
 * 此处按空数据返回，不参与解析。
 */
export function useByteSource(text: Ref<string>, mode: Ref<DataMode>) {
  const parsed = computed<ByteSourceState>(() => {
    if (mode.value === 'file') return { bytes: [], error: '' };
    try {
      const bytes = mode.value === 'hex' ? parseHexBytes(text.value) : utf8ToBytes(text.value);
      return { bytes, error: '' };
    } catch (error) {
      return { bytes: [], error: (error as Error).message };
    }
  });

  const byteLabel = computed(() => (parsed.value.error ? '—' : `${parsed.value.bytes.length} 字节`));

  return { parsed, byteLabel };
}
