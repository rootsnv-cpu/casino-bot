// casino-bot 기동 설정 — 네이티브 메모리 누수(@napi-rs/canvas) 완화 (2026-10-25)
// 근본원인: glibc malloc 아레나 파편화 (2026-10-03 확정). 1차 해결책=jemalloc preload.
module.exports = {
  apps: [{
    name: "casino-bot",
    script: "index.js",
    cwd: "/opt/casino-bot",
    exec_mode: "fork",
    // --expose-gc: index.js의 주기적 global.gc()가 캔버스 네이티브 버퍼를 조기 반환
    node_args: "--expose-gc",
    env: {
      // jemalloc: 아레나 파편화로 RSS를 OS에 반환 안 하는 glibc 대체 (진짜 근본책, 2026-10-03 검증)
      LD_PRELOAD: "/lib/x86_64-linux-gnu/libjemalloc.so.2",
      // 폴백: 혹시 preload가 떨어지면 glibc 아레나라도 2개로 제한
      MALLOC_ARENA_MAX: "2",
    },
    // 안전망: 그래도 누수 재발 시 1.5GB에서 자동 재시작 (예전 3.9GB 방지)
    max_memory_restart: "1500M",
  }],
};
