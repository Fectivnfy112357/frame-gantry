/**
 * 就绪聚合：mount 可以是异步；首帧必须等 __ready 落定。
 *
 * 这份源码是**唯一产源**：编译期把它原样写进宿主页面，测试用 new Function 执行同一段文本
 * 验证语义（避免「文档里的聚合」与「页面里的聚合」两份实现各自漂移）。
 *
 * 语义：allSettled 而不是 all —— 要把所有失败一次报全，而不是只报第一个
 * （只报第一个会让作者修一轮跑一轮）。任一 mount 或 required 资产加载失败 → ok=false，
 * 调用方据此拒绝进入绘制。
 */
export const READY_AGGREGATION_SOURCE = `function readyAggregate(mounts, assetLoads) {
  function failed(results) {
    var out = [];
    for (var i = 0; i < results.length; i++) {
      var r = results[i];
      if (r && r.status === 'rejected') {
        var reason = r.reason;
        out.push(reason);
      }
    }
    return out;
  }
  return Promise.allSettled(mounts).then(function (mountResults) {
    var more = typeof assetLoads === 'function' ? assetLoads() : (assetLoads || []);
    return Promise.allSettled(more).then(function (loadResults) {
      var causes = failed(mountResults).concat(failed(loadResults));
      var failures = causes.map(function (reason) { return String((reason && reason.message) || reason || 'rejected'); });
      return { ok: failures.length === 0, failures: failures, causes: causes };
    });
  });
}`

export interface ReadyAggregateResult {
  ok: boolean
  failures: string[]
  causes: unknown[]
}

export type ReadyAggregate = (
  mounts: Array<Promise<unknown>>,
  assetLoads?: Array<Promise<unknown>> | (() => Array<Promise<unknown>>)
) => Promise<ReadyAggregateResult>

/** 测试与自检入口：执行页面里同一份源码。 */
export function readyAggregateForTest(): ReadyAggregate {
  return new Function(READY_AGGREGATION_SOURCE + '\nreturn readyAggregate')() as ReadyAggregate
}
