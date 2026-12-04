import { lazy, Suspense, type ComponentType, type JSX } from 'react'

/**
 * 按需加载的视图：第一次用到才下载对应 chunk，启动时不用把阅读器、导图、
 * 长文编辑器这些重视图一起解析。
 *
 * 每个视图自带一层 Suspense（fallback 为空）：加载只有几十毫秒，
 * 用空白兜底比整页闪一个 loading 更安静，也不会把已经渲染好的外层藏起来。
 */
export function lazyView<P extends object>(
  loader: () => Promise<{ default: ComponentType<P> }>,
): ComponentType<P> {
  const Lazy = lazy(loader)
  return function LazyView(props: P) {
    return (
      <Suspense fallback={null}>
        <Lazy {...(props as P & JSX.IntrinsicAttributes)} />
      </Suspense>
    )
  }
}
