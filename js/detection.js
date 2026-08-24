/**
 * detection.js — 개선된 물방울 감지 모듈
 *
 * 주요 개선:
 *   1. equalizeHist / CLAHE 로 대비 강화 (알루미늄 위 물방울 대비 보정)
 *   2. 적응형 임계값 (로컬 대비 기반 — 저대비 환경에 강함)
 *   3. Canny 엣지 검출 (물방울 경계선 기반)
 *   4. Otsu 폴백
 *   5. 감도(sensitivity) 슬라이더로 파라미터 조절
 *   6. 미리보기(preview) 모드 — 이진화 결과를 실시간 확인
 *
 * Auto 모드: 적응형 → Canny → Otsu 순서로 시도, 첫 성공 반환
 */
(function () {
    'use strict';

    window.DropletApp = window.DropletApp || {};

    const Detection = {
        isReady: false,

        /** 감도 (0–100). 높을수록 더 약한 대비도 감지 */
        sensitivity: 50,

        /** 감지 모드: 'auto' | 'adaptive' | 'canny' | 'otsu' | 'manual' */
        mode: 'auto',

        /** 수동 임계값 (mode === 'manual' 일 때만 사용) */
        manualThreshold: 127,

        setReady() {
            this.isReady = true;
        },

        // ────────────────────────────────────────────
        // 대비 강화
        // ────────────────────────────────────────────
        _enhance(gray) {
            const dst = new cv.Mat();
            try {
                // CLAHE (로컬 대비 강화) 시도
                const clahe = new cv.CLAHE(3.0, new cv.Size(8, 8));
                clahe.apply(gray, dst);
                clahe.delete();
                return dst;
            } catch (_) {
                // OpenCV.js 빌드에 CLAHE 미포함 시 → 전역 히스토그램 평활화
                cv.equalizeHist(gray, dst);
                return dst;
            }
        },

        // ────────────────────────────────────────────
        // 전략 1: 적응형 임계값 (저대비에 가장 강함)
        // ────────────────────────────────────────────
        _strategyAdaptive(enhanced, sens) {
            const blur = new cv.Mat();
            const bin = new cv.Mat();
            try {
                cv.GaussianBlur(enhanced, blur, new cv.Size(7, 7), 0);

                // blockSize: 이미지 크기에 비례, 홀수여야 함
                let bs = Math.round(enhanced.cols / 8);
                if (bs % 2 === 0) bs++;
                if (bs < 11) bs = 11;

                // C 상수: sens 가 높을수록 C 가 작아져 → 더 민감
                const C = Math.max(2, 15 - sens * 0.13);

                cv.adaptiveThreshold(
                    blur, bin, 255,
                    cv.ADAPTIVE_THRESH_GAUSSIAN_C,
                    cv.THRESH_BINARY_INV,
                    bs, C
                );
                return bin;
            } finally {
                blur.delete();
            }
        },

        // ────────────────────────────────────────────
        // 전략 2: Canny 엣지 기반
        // ────────────────────────────────────────────
        _strategyCanny(enhanced, sens) {
            const blur = new cv.Mat();
            const edges = new cv.Mat();
            const closed = new cv.Mat();
            try {
                cv.GaussianBlur(enhanced, blur, new cv.Size(5, 5), 0);

                const lo = Math.max(10, 80 - sens * 0.7);
                const hi = lo * 2.5;
                cv.Canny(blur, edges, lo, hi);

                // 엣지를 팽창 + 닫힘 연산으로 윤곽 연결
                const k1 = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(3, 3));
                cv.dilate(edges, closed, k1);
                k1.delete();

                const k2 = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(13, 13));
                cv.morphologyEx(closed, closed, cv.MORPH_CLOSE, k2);
                k2.delete();

                return closed;
            } finally {
                blur.delete();
                edges.delete();
            }
        },

        // ────────────────────────────────────────────
        // 전략 3: Otsu (전역 이진화)
        // ────────────────────────────────────────────
        _strategyOtsu(enhanced) {
            const blur = new cv.Mat();
            const bin = new cv.Mat();
            try {
                cv.GaussianBlur(enhanced, blur, new cv.Size(7, 7), 0);
                cv.threshold(blur, bin, 0, 255, cv.THRESH_BINARY_INV + cv.THRESH_OTSU);
                return bin;
            } finally {
                blur.delete();
            }
        },

        // ────────────────────────────────────────────
        // 전략 4: 수동 임계값
        // ────────────────────────────────────────────
        _strategyManual(enhanced, thr) {
            const blur = new cv.Mat();
            const bin = new cv.Mat();
            try {
                cv.GaussianBlur(enhanced, blur, new cv.Size(7, 7), 0);
                cv.threshold(blur, bin, thr, 255, cv.THRESH_BINARY_INV);
                return bin;
            } finally {
                blur.delete();
            }
        },

        // ────────────────────────────────────────────
        // 이진 이미지 → 윤곽선 → 최대 바운딩 박스
        // ────────────────────────────────────────────
        _extract(binary, totalArea) {
            const morphed = new cv.Mat();
            const kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(5, 5));

            try {
                cv.morphologyEx(binary, morphed, cv.MORPH_OPEN, kernel);
                cv.morphologyEx(morphed, morphed, cv.MORPH_CLOSE, kernel);

                const contours = new cv.MatVector();
                const hierarchy = new cv.Mat();
                cv.findContours(morphed, contours, hierarchy,
                    cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

                if (contours.size() === 0) {
                    contours.delete(); hierarchy.delete();
                    return null;
                }

                let maxArea = 0;
                let maxIdx = -1;

                for (let i = 0; i < contours.size(); i++) {
                    const a = cv.contourArea(contours.get(i));
                    if (a > maxArea && a > totalArea * 0.0005 && a < totalArea * 0.75) {
                        maxArea = a;
                        maxIdx = i;
                    }
                }

                if (maxIdx === -1) {
                    contours.delete(); hierarchy.delete();
                    return null;
                }

                const c = contours.get(maxIdx);
                const rect = cv.boundingRect(c);
                const pts = [];
                const d = c.data32S;
                for (let i = 0; i < d.length; i += 2) {
                    pts.push({ x: d[i], y: d[i + 1] });
                }

                const result = {
                    widthPx: rect.width,
                    heightPx: rect.height,
                    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                    contourPoints: pts,
                    area: maxArea,
                };

                contours.delete();
                hierarchy.delete();
                return result;
            } finally {
                morphed.delete();
                kernel.delete();
            }
        },

        // ────────────────────────────────────────────
        // 메인 분석 함수
        // ────────────────────────────────────────────
        analyzeDroplet(imageData) {
            if (!this.isReady) throw new Error('OpenCV not ready');

            const src = cv.matFromImageData(imageData);
            const gray = new cv.Mat();

            try {
                cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
                const enh = this._enhance(gray);
                const total = imageData.width * imageData.height;

                let result = null;

                if (this.mode === 'manual') {
                    const b = this._strategyManual(enh, this.manualThreshold);
                    result = this._extract(b, total);
                    b.delete();
                } else if (this.mode === 'adaptive') {
                    const b = this._strategyAdaptive(enh, this.sensitivity);
                    result = this._extract(b, total);
                    b.delete();
                } else if (this.mode === 'canny') {
                    const b = this._strategyCanny(enh, this.sensitivity);
                    result = this._extract(b, total);
                    b.delete();
                } else if (this.mode === 'otsu') {
                    const b = this._strategyOtsu(enh);
                    result = this._extract(b, total);
                    b.delete();
                } else {
                    // ── AUTO: 순서대로 시도 ──
                    const strategies = [
                        () => this._strategyAdaptive(enh, this.sensitivity),
                        () => this._strategyCanny(enh, this.sensitivity),
                        () => this._strategyOtsu(enh),
                    ];
                    for (const fn of strategies) {
                        const b = fn();
                        result = this._extract(b, total);
                        b.delete();
                        if (result) break;
                    }
                }

                enh.delete();
                return result;
            } finally {
                src.delete();
                gray.delete();
            }
        },

        // ────────────────────────────────────────────
        // 미리보기: 현재 설정의 이진화 결과를 ImageData 로 반환
        // ────────────────────────────────────────────
        getPreview(imageData) {
            if (!this.isReady) return null;

            const src = cv.matFromImageData(imageData);
            const gray = new cv.Mat();

            try {
                cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
                const enh = this._enhance(gray);

                let bin;
                switch (this.mode) {
                    case 'manual':
                        bin = this._strategyManual(enh, this.manualThreshold);
                        break;
                    case 'canny':
                        bin = this._strategyCanny(enh, this.sensitivity);
                        break;
                    case 'otsu':
                        bin = this._strategyOtsu(enh);
                        break;
                    default: // auto, adaptive
                        bin = this._strategyAdaptive(enh, this.sensitivity);
                        break;
                }
                enh.delete();

                // 모폴로지
                const morphed = new cv.Mat();
                const k = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(5, 5));
                cv.morphologyEx(bin, morphed, cv.MORPH_OPEN, k);
                cv.morphologyEx(morphed, morphed, cv.MORPH_CLOSE, k);
                k.delete();
                bin.delete();

                // GRAY → RGBA
                const rgba = new cv.Mat();
                cv.cvtColor(morphed, rgba, cv.COLOR_GRAY2RGBA);
                morphed.delete();

                const out = new ImageData(
                    new Uint8ClampedArray(rgba.data),
                    rgba.cols, rgba.rows
                );
                rgba.delete();
                return out;
            } finally {
                src.delete();
                gray.delete();
            }
        },
    };

    window.DropletApp.Detection = Detection;
})();
