/** Something wrong with the code, from the compiler or a check. No Node APIs: the smoke runner uses it too. */
export interface Problem {
  /** 'type', 'render', 'raw-text', 'not-installed', 'syntax', ... */
  kind: string;
  message: string;
  plugin?: string | undefined;
  slot?: string | undefined;
  file?: string | undefined;
  line?: number;
  col?: number;
  code?: string;
  /** 'first render', 'onPress on Pressable#3.onPress', ... */
  during?: string;
  module?: string;
  importer?: string;
}
