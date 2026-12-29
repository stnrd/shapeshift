type ReactNativeModule = typeof import('react-native');

export type PreviewOS = 'ios' | 'android';
export type PreviewPlatform = 'device' | PreviewOS;

export function withPlatformPreview(ReactNative: ReactNativeModule, os: () => PreviewOS): ReactNativeModule {
  const Platform = new Proxy(ReactNative.Platform, {
    get(target, property, receiver) {
      if (property === 'OS') return os();
      if (property === 'select') {
        return (choices: Record<string, unknown>) => {
          const current = os();
          if (current in choices) return choices[current];
          if ('native' in choices) return choices.native;
          return choices.default;
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });

  return new Proxy(ReactNative, {
    get(target, property, receiver) {
      if (property === 'Platform') return Platform;
      return Reflect.get(target, property, receiver);
    },
  });
}
