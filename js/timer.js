/**
 * timer.js — 10초 카운트다운 타이머
 *
 * performance.now() 기반으로 정확한 시간 측정을 합니다.
 * 50ms 간격 tick 으로 부드러운 UI 갱신을 제공합니다.
 */
(function () {
    'use strict';

    window.DropletApp = window.DropletApp || {};

    const Timer = {
        /** 총 대기 시간(초) */
        duration: 10.0,
        /** 남은 시간(초) */
        remaining: 0,
        /** @type {number|null} */
        intervalId: null,
        /** @type {Function|null} */
        onTick: null,
        /** @type {Function|null} */
        onComplete: null,
        /** 현재 실행 중 여부 */
        isRunning: false,

        /**
         * 타이머 시작
         * @param {Function} onTick     - (remaining: number) => void  매 50ms 호출
         * @param {Function} onComplete - () => void  0초 도달 시 호출
         */
        start(onTick, onComplete) {
            this.stop(); // 혹시 이전 타이머가 돌고 있으면 정리

            this.remaining = this.duration;
            this.isRunning = true;
            this.onTick = onTick;
            this.onComplete = onComplete;

            // 첫 tick 즉시 실행
            if (this.onTick) this.onTick(this.remaining);

            const startTime = performance.now();

            this.intervalId = setInterval(() => {
                const elapsed = (performance.now() - startTime) / 1000;
                this.remaining = Math.max(0, this.duration - elapsed);

                if (this.onTick) this.onTick(this.remaining);

                if (this.remaining <= 0) {
                    this.stop();
                    if (this.onComplete) this.onComplete();
                }
            }, 50);
        },

        /**
         * 타이머 정지 (콜백 호출 없음)
         */
        stop() {
            if (this.intervalId !== null) {
                clearInterval(this.intervalId);
                this.intervalId = null;
            }
            this.isRunning = false;
        },

        /**
         * 타이머 리셋
         */
        reset() {
            this.stop();
            this.remaining = this.duration;
        },
    };

    window.DropletApp.Timer = Timer;
})();
