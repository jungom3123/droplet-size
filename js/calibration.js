/**
 * calibration.js — 캘리브레이션 모듈 (자동 + 수동)
 *
 * ▸ 수동 모드: 10mm×10mm 정사각형 네 꼭짓점을 터치하여 스케일 계산
 * ▸ 자동 모드: OpenCV.js 로 카메라 화면에서 검은 테두리 정사각형을 자동 탐지
 *
 * 꼭짓점 순서: 좌상 → 우상 → 우하 → 좌하 (시계 방향)
 */
(function () {
    'use strict';

    window.DropletApp = window.DropletApp || {};

    const Calibration = {
        /** 표준 정사각형 한 변의 실제 길이 (mm) */
        SQUARE_SIZE_MM: 10,

        /** 탭된 꼭짓점 좌표 배열 (비디오 좌표계) */
        points: [],
        /** mm/px 스케일 팩터 */
        scaleFactor: null,
        /** 수동 캘리브 모드 진행 중 */
        isActive: false,

        /** @type {Function|null} */
        onPointAdded: null,
        /** @type {Function|null} */
        onComplete: null,

        // ═══════════════════════════════════════════
        //  수동 캘리브레이션 (기존)
        // ═══════════════════════════════════════════
        startManual(onPointAdded, onComplete) {
            this.points = [];
            this.scaleFactor = null;
            this.isActive = true;
            this.onPointAdded = onPointAdded;
            this.onComplete = onComplete;
        },

        addPoint(videoX, videoY) {
            if (!this.isActive || this.points.length >= 4) return;
            this.points.push({ x: videoX, y: videoY });

            if (this.onPointAdded) {
                this.onPointAdded(this.points.length, [...this.points]);
            }
            if (this.points.length === 4) {
                this._calculate();
            }
        },

        // ═══════════════════════════════════════════
        //  자동 캘리브레이션
        // ═══════════════════════════════════════════
        /**
         * 카메라 프레임에서 검은 테두리 정사각형을 자동 탐지하여 캘리브레이션
         *
         * @param {ImageData} imageData - 캡처된 프레임
         * @returns {{ success: boolean, corners?: Array, scaleFactor?: number, message?: string }}
         */
        autoDetect(imageData) {
            if (typeof cv === 'undefined') {
                return { success: false, message: 'OpenCV 미로드' };
            }

            const src = cv.matFromImageData(imageData);
            const gray = new cv.Mat();
            const blur = new cv.Mat();
            const binary = new cv.Mat();

            try {
                cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
                cv.GaussianBlur(gray, blur, new cv.Size(5, 5), 0);

                // ── 적응형 임계값으로 검은 테두리 검출 ──
                let bs = Math.round(gray.cols / 8);
                if (bs % 2 === 0) bs++;
                if (bs < 11) bs = 11;

                cv.adaptiveThreshold(
                    blur, binary, 255,
                    cv.ADAPTIVE_THRESH_GAUSSIAN_C,
                    cv.THRESH_BINARY_INV,
                    bs, 5
                );

                // ── 윤곽선 탐색 ──
                const contours = new cv.MatVector();
                const hierarchy = new cv.Mat();
                cv.findContours(
                    binary, contours, hierarchy,
                    cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE
                );

                const totalArea = imageData.width * imageData.height;
                let bestCorners = null;
                let bestScore = 0;

                for (let i = 0; i < contours.size(); i++) {
                    const contour = contours.get(i);
                    const area = cv.contourArea(contour);

                    // 크기 필터 (너무 작거나 너무 크면 무시)
                    if (area < totalArea * 0.002 || area > totalArea * 0.5) continue;

                    // 다각형 근사
                    const peri = cv.arcLength(contour, true);
                    const approx = new cv.Mat();
                    cv.approxPolyDP(contour, approx, 0.02 * peri, true);

                    if (approx.rows === 4 && cv.isContourConvex(approx)) {
                        const rect = cv.boundingRect(approx);
                        const aspect = rect.width / rect.height;

                        // 정사각형 판별: 종횡비 0.7~1.3
                        if (aspect > 0.7 && aspect < 1.3) {
                            const rectArea = rect.width * rect.height;
                            const fillRatio = area / rectArea;
                            const squareness = 1 - Math.abs(1 - aspect);
                            const score = squareness * fillRatio * area;

                            if (score > bestScore) {
                                bestScore = score;

                                const corners = [];
                                for (let j = 0; j < 4; j++) {
                                    corners.push({
                                        x: approx.data32S[j * 2],
                                        y: approx.data32S[j * 2 + 1],
                                    });
                                }
                                bestCorners = corners;
                            }
                        }
                    }
                    approx.delete();
                }

                contours.delete();
                hierarchy.delete();

                if (!bestCorners) {
                    return {
                        success: false,
                        message: '정사각형을 찾지 못했습니다.\n검은 테두리가 카메라에 잘 보이는지 확인해주세요.',
                    };
                }

                // ── 꼭짓점 정렬 (좌상→우상→우하→좌하) ──
                const sorted = this._sortCorners(bestCorners);

                // ── 스케일 계산 ──
                this.points = sorted;
                this._calculate();

                return {
                    success: true,
                    corners: sorted,
                    scaleFactor: this.scaleFactor,
                };
            } finally {
                src.delete();
                gray.delete();
                blur.delete();
                binary.delete();
            }
        },

        /**
         * 4개 꼭짓점을 시계 방향(좌상→우상→우하→좌하)으로 정렬
         */
        _sortCorners(corners) {
            // 중심점
            const cx = corners.reduce((s, p) => s + p.x, 0) / 4;
            const cy = corners.reduce((s, p) => s + p.y, 0) / 4;

            // 각도 기준 정렬
            const withAngle = corners.map((p) => ({
                ...p,
                angle: Math.atan2(p.y - cy, p.x - cx),
            }));

            withAngle.sort((a, b) => a.angle - b.angle);

            // atan2 결과: 좌하(-π~-π/2), 좌상(-π/2~0), 우상(0~π/2), 우하(π/2~π)
            // 우리가 원하는 순서: 좌상, 우상, 우하, 좌하
            // Y 기준으로 상위 2개, 하위 2개 분리
            const sorted = [...corners].sort((a, b) => a.y - b.y);
            const topTwo = sorted.slice(0, 2).sort((a, b) => a.x - b.x);
            const botTwo = sorted.slice(2, 4).sort((a, b) => a.x - b.x);

            return [topTwo[0], topTwo[1], botTwo[1], botTwo[0]];
        },

        // ═══════════════════════════════════════════
        //  공통
        // ═══════════════════════════════════════════
        _calculate() {
            const p = this.points;
            const sides = [];
            for (let i = 0; i < 4; i++) {
                const j = (i + 1) % 4;
                const dx = p[j].x - p[i].x;
                const dy = p[j].y - p[i].y;
                sides.push(Math.sqrt(dx * dx + dy * dy));
            }

            const avgPx = sides.reduce((a, b) => a + b, 0) / sides.length;
            this.scaleFactor = this.SQUARE_SIZE_MM / avgPx;
            this.isActive = false;

            console.log(
                `[캘리브레이션 완료]\n` +
                `  변 길이(px): ${sides.map((s) => s.toFixed(1)).join(', ')}\n` +
                `  평균: ${avgPx.toFixed(1)} px\n` +
                `  스케일: ${this.scaleFactor.toFixed(4)} mm/px`
            );

            if (this.onComplete) {
                this.onComplete(this.scaleFactor);
            }
        },

        pixelsToMm(px) {
            return this.scaleFactor !== null ? px * this.scaleFactor : null;
        },

        isCalibrated() {
            return this.scaleFactor !== null;
        },

        reset() {
            this.points = [];
            this.scaleFactor = null;
            this.isActive = false;
        },
    };

    window.DropletApp.Calibration = Calibration;
})();
