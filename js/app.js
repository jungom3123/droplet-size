/**
 * app.js — 메인 앱 컨트롤러 (v2)
 *
 * 개선사항:
 *   ▸ 자동 / 수동 캘리브레이션 분리
 *   ▸ 감도(sensitivity) 슬라이더
 *   ▸ 감지 모드 선택 (자동/적응형/Canny/Otsu/수동임계값)
 *   ▸ 미리보기(preview) 토글
 *
 * 상태 머신:
 *   LOADING → IDLE → CALIBRATING → READY → COUNTING → RESULT
 *                ↑                                        |
 *                |________________________________________|
 */
(function () {
    'use strict';

    const App = window.DropletApp;

    // ── DOM Cache ─────────────────────────────────
    const el = {};
    const $ = (id) => document.getElementById(id);

    // ── State ─────────────────────────────────────
    let state = 'LOADING';
    let measurementHistory = [];
    let previewActive = false;
    let previewRAF = null;

    // ── Init ──────────────────────────────────────
    async function init() {
        cacheElements();
        bindEvents();

        try {
            App.Camera.init(el.video, el.captureCanvas);
            const res = await App.Camera.start();
            console.log(`카메라 시작: ${res.width}×${res.height}`);
            resizeOverlay();
            window.addEventListener('resize', resizeOverlay);
        } catch (err) {
            showCameraError(err);
            return;
        }

        pollOpenCV();
    }

    function cacheElements() {
        el.video            = $('camera-video');
        el.overlayCanvas    = $('overlay-canvas');
        el.captureCanvas    = $('capture-canvas');
        el.resultCanvas     = $('result-canvas');
        el.timerDisplay     = $('timer-display');
        el.timerValue       = $('timer-value');
        el.calibGuide       = $('calibration-guide');
        el.calibInstruction = $('calibration-instruction');
        el.calibDots        = document.querySelectorAll('#calibration-progress .dot');
        el.resultsPanel     = $('results-panel');
        el.resultWidth      = $('result-width');
        el.resultHeight     = $('result-height');
        el.btnCalibAuto     = $('btn-calib-auto');
        el.btnCalibManual   = $('btn-calib-manual');
        el.btnStart         = $('btn-start');
        el.btnRetry         = $('btn-retry');
        el.historyPanel     = $('history-panel');
        el.historyList      = $('history-list');
        el.opencvStatus     = $('opencv-status');
        el.calibStatus      = $('calibration-status');
        el.cameraError      = $('camera-error');

        // 감지 설정 UI
        el.settingsPanel    = $('detection-settings');
        el.sensitivitySlider = $('sensitivity-slider');
        el.sensitivityValue = $('sensitivity-value');
        el.detectionMode    = $('detection-mode');
        el.thresholdGroup   = $('manual-threshold-group');
        el.thresholdSlider  = $('threshold-slider');
        el.thresholdValue   = $('threshold-value');
        el.btnPreview       = $('btn-preview');

        el.overlayCtx = el.overlayCanvas.getContext('2d');
    }

    function bindEvents() {
        el.btnCalibAuto.addEventListener('click', startAutoCalibration);
        el.btnCalibManual.addEventListener('click', startManualCalibration);
        el.btnStart.addEventListener('click', startMeasurement);
        el.btnRetry.addEventListener('click', returnToReady);

        el.overlayCanvas.addEventListener('click', handleCanvasClick);
        el.overlayCanvas.addEventListener('touchstart', handleCanvasTouch, { passive: false });

        // 감지 설정
        el.sensitivitySlider.addEventListener('input', onSensitivityChange);
        el.detectionMode.addEventListener('change', onModeChange);
        el.thresholdSlider.addEventListener('input', onThresholdChange);
        el.btnPreview.addEventListener('click', togglePreview);
    }

    // ── OpenCV Loading ────────────────────────────
    function pollOpenCV() {
        setStatusDot(el.opencvStatus, 'loading');
        setStatusText(el.opencvStatus, 'OpenCV 로딩중…');

        const check = () => {
            if (typeof cv !== 'undefined') {
                try {
                    const m = new cv.Mat(); m.delete();
                    onOpenCvLoaded();
                    return;
                } catch (_) { /* 아직 초기화 안됨 */ }
            }
            setTimeout(check, 200);
        };
        check();
    }

    function onOpenCvLoaded() {
        App.Detection.setReady();
        setStatusDot(el.opencvStatus, 'on');
        setStatusText(el.opencvStatus, 'OpenCV 준비완료');
        el.btnCalibAuto.disabled = false;
        el.btnCalibManual.disabled = false;
        setState('IDLE');
        console.log('OpenCV.js 로딩 완료');
    }

    // ── State Machine ─────────────────────────────
    function setState(newState) {
        state = newState;
        updateUI();
    }

    function updateUI() {
        el.timerDisplay.classList.add('hidden');
        el.calibGuide.classList.add('hidden');
        el.resultsPanel.classList.add('hidden');
        el.overlayCanvas.classList.remove('interactive');

        switch (state) {
            case 'LOADING':
                el.btnCalibAuto.disabled = true;
                el.btnCalibManual.disabled = true;
                el.btnStart.disabled = true;
                break;

            case 'IDLE':
                el.btnCalibAuto.disabled = false;
                el.btnCalibManual.disabled = false;
                el.btnStart.disabled = true;
                break;

            case 'CALIBRATING':
                el.calibGuide.classList.remove('hidden');
                el.overlayCanvas.classList.add('interactive');
                el.btnCalibAuto.disabled = true;
                el.btnCalibManual.disabled = true;
                el.btnStart.disabled = true;
                break;

            case 'READY':
                el.btnCalibAuto.disabled = false;
                el.btnCalibManual.disabled = false;
                el.btnStart.disabled = false;
                break;

            case 'COUNTING':
                el.timerDisplay.classList.remove('hidden');
                el.btnCalibAuto.disabled = true;
                el.btnCalibManual.disabled = true;
                el.btnStart.disabled = true;
                break;

            case 'RESULT':
                el.resultsPanel.classList.remove('hidden');
                el.btnCalibAuto.disabled = false;
                el.btnCalibManual.disabled = false;
                el.btnStart.disabled = false;
                break;
        }
    }

    // ── Overlay ───────────────────────────────────
    function resizeOverlay() {
        const r = el.video.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        el.overlayCanvas.width = r.width * dpr;
        el.overlayCanvas.height = r.height * dpr;
        el.overlayCanvas.style.width = r.width + 'px';
        el.overlayCanvas.style.height = r.height + 'px';
        el.overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

        if (state === 'CALIBRATING') drawCalibrationPoints();
    }

    function clearOverlay() {
        const dpr = window.devicePixelRatio || 1;
        el.overlayCtx.clearRect(
            0, 0,
            el.overlayCanvas.width / dpr,
            el.overlayCanvas.height / dpr
        );
    }

    // ── Touch / Click ─────────────────────────────
    function handleCanvasTouch(e) {
        e.preventDefault();
        const t = e.touches[0];
        const r = el.overlayCanvas.getBoundingClientRect();
        processClick(t.clientX - r.left, t.clientY - r.top);
    }

    function handleCanvasClick(e) {
        const r = el.overlayCanvas.getBoundingClientRect();
        processClick(e.clientX - r.left, e.clientY - r.top);
    }

    function processClick(dx, dy) {
        if (state !== 'CALIBRATING') return;
        const dr = el.video.getBoundingClientRect();
        const vp = App.Camera.displayToVideo(dx, dy, dr.width, dr.height);
        App.Calibration.addPoint(vp.x, vp.y);
    }

    // ═══════════════════════════════════════════════
    //  자동 캘리브레이션
    // ═══════════════════════════════════════════════
    function startAutoCalibration() {
        stopPreview();
        clearOverlay();
        App.Calibration.reset();
        App.Calibration.onComplete = onCalibComplete;

        const imageData = App.Camera.captureFrame();
        const result = App.Calibration.autoDetect(imageData);

        if (result.success) {
            // 감지된 사각형을 오버레이에 표시
            drawDetectedSquare(result.corners);
            onCalibComplete(result.scaleFactor);
        } else {
            alert(result.message || '정사각형을 찾지 못했습니다.');
        }
    }

    function drawDetectedSquare(corners) {
        clearOverlay();
        const ctx = el.overlayCtx;
        const dr = el.video.getBoundingClientRect();

        // 정사각형 선
        ctx.beginPath();
        for (let i = 0; i < 4; i++) {
            const dp = App.Camera.videoToDisplay(
                corners[i].x, corners[i].y, dr.width, dr.height
            );
            if (i === 0) ctx.moveTo(dp.x, dp.y);
            else ctx.lineTo(dp.x, dp.y);
        }
        ctx.closePath();
        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        // 꼭짓점 원 + 번호
        corners.forEach((pt, i) => {
            const dp = App.Camera.videoToDisplay(pt.x, pt.y, dr.width, dr.height);
            ctx.beginPath();
            ctx.arc(dp.x, dp.y, 8, 0, Math.PI * 2);
            ctx.fillStyle = '#10b981';
            ctx.fill();
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 2;
            ctx.stroke();

            ctx.fillStyle = '#fff';
            ctx.font = 'bold 10px Inter, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(i + 1), dp.x, dp.y);
        });
    }

    // ═══════════════════════════════════════════════
    //  수동 캘리브레이션 (기존)
    // ═══════════════════════════════════════════════
    function startManualCalibration() {
        stopPreview();
        App.Calibration.reset();
        clearOverlay();

        App.Calibration.startManual(onCalibPoint, onCalibComplete);
        setState('CALIBRATING');
        updateCalibInstruction(0);
    }

    function onCalibPoint(count) {
        el.calibDots.forEach((d, i) => d.classList.toggle('active', i < count));
        drawCalibrationPoints();
        updateCalibInstruction(count);
    }

    const CALIB_MSG = [
        '10×10mm 정사각형의 ① 왼쪽 위 꼭짓점을 탭하세요',
        '② 오른쪽 위 꼭짓점을 탭하세요',
        '③ 오른쪽 아래 꼭짓점을 탭하세요',
        '④ 왼쪽 아래 꼭짓점을 탭하세요',
    ];

    function updateCalibInstruction(n) {
        if (n < 4) el.calibInstruction.textContent = CALIB_MSG[n];
    }

    function drawCalibrationPoints() {
        clearOverlay();
        const ctx = el.overlayCtx;
        const dr = el.video.getBoundingClientRect();
        const pts = App.Calibration.points;

        pts.forEach((pt, i) => {
            const dp = App.Camera.videoToDisplay(pt.x, pt.y, dr.width, dr.height);

            ctx.beginPath();
            ctx.arc(dp.x, dp.y, 9, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(6, 182, 212, 0.9)';
            ctx.fill();
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 2;
            ctx.stroke();

            ctx.fillStyle = '#fff';
            ctx.font = 'bold 11px Inter, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(i + 1), dp.x, dp.y);

            if (i > 0) {
                const prev = App.Camera.videoToDisplay(
                    pts[i - 1].x, pts[i - 1].y, dr.width, dr.height
                );
                ctx.beginPath();
                ctx.moveTo(prev.x, prev.y);
                ctx.lineTo(dp.x, dp.y);
                ctx.strokeStyle = 'rgba(6, 182, 212, 0.5)';
                ctx.lineWidth = 1.5;
                ctx.setLineDash([6, 4]);
                ctx.stroke();
                ctx.setLineDash([]);
            }

            if (i === 3) {
                const first = App.Camera.videoToDisplay(
                    pts[0].x, pts[0].y, dr.width, dr.height
                );
                ctx.beginPath();
                ctx.moveTo(dp.x, dp.y);
                ctx.lineTo(first.x, first.y);
                ctx.strokeStyle = 'rgba(6, 182, 212, 0.5)';
                ctx.lineWidth = 1.5;
                ctx.setLineDash([6, 4]);
                ctx.stroke();
                ctx.setLineDash([]);
            }
        });
    }

    function onCalibComplete(scaleFactor) {
        setStatusDot(el.calibStatus, 'on');
        setStatusText(el.calibStatus, `${scaleFactor.toFixed(3)} mm/px`);
        setState('READY');

        setTimeout(() => {
            if (state === 'READY') clearOverlay();
        }, 1500);
    }

    // ═══════════════════════════════════════════════
    //  감지 설정
    // ═══════════════════════════════════════════════
    function onSensitivityChange() {
        const v = parseInt(el.sensitivitySlider.value, 10);
        el.sensitivityValue.textContent = v;
        App.Detection.sensitivity = v;
    }

    function onModeChange() {
        const m = el.detectionMode.value;
        App.Detection.mode = m;
        el.thresholdGroup.classList.toggle('hidden', m !== 'manual');
    }

    function onThresholdChange() {
        const v = parseInt(el.thresholdSlider.value, 10);
        el.thresholdValue.textContent = v;
        App.Detection.manualThreshold = v;
    }

    // ═══════════════════════════════════════════════
    //  미리보기 (실시간 이진화 오버레이)
    // ═══════════════════════════════════════════════
    function togglePreview() {
        if (previewActive) {
            stopPreview();
            el.btnPreview.textContent = '👁 미리보기';
            el.btnPreview.classList.remove('active');
        } else {
            startPreview();
            el.btnPreview.textContent = '👁 미리보기 끄기';
            el.btnPreview.classList.add('active');
        }
    }

    function startPreview() {
        previewActive = true;
        renderPreviewFrame();
    }

    function stopPreview() {
        previewActive = false;
        if (previewRAF) {
            cancelAnimationFrame(previewRAF);
            previewRAF = null;
        }
        clearOverlay();
    }

    function renderPreviewFrame() {
        if (!previewActive || state === 'COUNTING' || state === 'RESULT') return;

        try {
            const imageData = App.Camera.captureFrame();
            const preview = App.Detection.getPreview(imageData);

            if (preview) {
                // 프리뷰를 오버레이 캔버스에 반투명으로 표시
                const tmpCanvas = document.createElement('canvas');
                tmpCanvas.width = preview.width;
                tmpCanvas.height = preview.height;
                tmpCanvas.getContext('2d').putImageData(preview, 0, 0);

                const ctx = el.overlayCtx;
                const dpr = window.devicePixelRatio || 1;
                const w = el.overlayCanvas.width / dpr;
                const h = el.overlayCanvas.height / dpr;

                ctx.clearRect(0, 0, w, h);
                ctx.globalAlpha = 0.45;
                ctx.drawImage(tmpCanvas, 0, 0, w, h);
                ctx.globalAlpha = 1.0;
            }
        } catch (e) {
            console.warn('Preview error:', e);
        }

        previewRAF = requestAnimationFrame(renderPreviewFrame);
    }

    // ═══════════════════════════════════════════════
    //  측정
    // ═══════════════════════════════════════════════
    function startMeasurement() {
        if (!App.Calibration.isCalibrated()) {
            alert('먼저 캘리브레이션을 수행해주세요.');
            return;
        }

        stopPreview();
        clearOverlay();
        setState('COUNTING');

        App.Timer.start(onTimerTick, onTimerComplete);
    }

    function onTimerTick(remaining) {
        el.timerValue.textContent = remaining.toFixed(1);

        if (remaining <= 3) {
            el.timerValue.style.color = '#ef4444';
            el.timerValue.style.textShadow = '0 0 60px rgba(239,68,68,0.4), 0 2px 8px rgba(0,0,0,0.5)';
        } else if (remaining <= 5) {
            el.timerValue.style.color = '#f59e0b';
            el.timerValue.style.textShadow = '0 0 60px rgba(245,158,11,0.3), 0 2px 8px rgba(0,0,0,0.5)';
        } else {
            el.timerValue.style.color = '#f1f5f9';
            el.timerValue.style.textShadow = '0 0 60px rgba(6,182,212,0.3), 0 2px 8px rgba(0,0,0,0.5)';
        }
    }

    function onTimerComplete() {
        const imageData = App.Camera.captureFrame();
        const result = App.Detection.analyzeDroplet(imageData);

        if (!result) {
            alert(
                '물방울을 감지할 수 없습니다.\n\n' +
                '시도해 볼 것:\n' +
                '• 감도 슬라이더를 높여보세요\n' +
                '• 감지 모드를 변경해보세요\n' +
                '• 미리보기로 감지 상태를 확인해보세요\n' +
                '• 조명을 조절해보세요'
            );
            setState('READY');
            return;
        }

        const wMm = App.Calibration.pixelsToMm(result.widthPx);
        const hMm = App.Calibration.pixelsToMm(result.heightPx);
        showResults(result, wMm, hMm, imageData);
    }

    // ═══════════════════════════════════════════════
    //  결과
    // ═══════════════════════════════════════════════
    function showResults(det, wMm, hMm, imageData) {
        el.resultWidth.textContent = wMm.toFixed(2);
        el.resultHeight.textContent = hMm.toFixed(2);
        drawResultCanvas(det, imageData);
        addHistory(wMm, hMm);
        setState('RESULT');
    }

    function drawResultCanvas(det, imageData) {
        const canvas = el.resultCanvas;
        const ctx = canvas.getContext('2d');

        const maxW = 340, maxH = 260;
        const s = Math.min(maxW / imageData.width, maxH / imageData.height);
        canvas.width = Math.round(imageData.width * s);
        canvas.height = Math.round(imageData.height * s);

        const tmp = document.createElement('canvas');
        tmp.width = imageData.width;
        tmp.height = imageData.height;
        tmp.getContext('2d').putImageData(imageData, 0, 0);
        ctx.drawImage(tmp, 0, 0, canvas.width, canvas.height);

        // 윤곽선 (녹색)
        if (det.contourPoints.length > 2) {
            ctx.beginPath();
            ctx.moveTo(det.contourPoints[0].x * s, det.contourPoints[0].y * s);
            for (let i = 1; i < det.contourPoints.length; i++) {
                ctx.lineTo(det.contourPoints[i].x * s, det.contourPoints[i].y * s);
            }
            ctx.closePath();
            ctx.strokeStyle = '#10b981';
            ctx.lineWidth = 2;
            ctx.stroke();
        }

        // 바운딩 박스 (점선)
        const r = det.rect;
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(r.x * s, r.y * s, r.width * s, r.height * s);
        ctx.setLineDash([]);

        // 치수선
        dimLine(ctx, r.x * s, r.y * s - 8, (r.x + r.width) * s, r.y * s - 8, '#06b6d4');
        dimLine(ctx, (r.x + r.width) * s + 8, r.y * s, (r.x + r.width) * s + 8, (r.y + r.height) * s, '#06b6d4');
    }

    function dimLine(ctx, x1, y1, x2, y2, c) {
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
        ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.stroke();
        const L = 5;
        const hz = Math.abs(y2 - y1) < 2;
        ctx.beginPath();
        if (hz) {
            ctx.moveTo(x1, y1 - L); ctx.lineTo(x1, y1 + L);
            ctx.moveTo(x2, y2 - L); ctx.lineTo(x2, y2 + L);
        } else {
            ctx.moveTo(x1 - L, y1); ctx.lineTo(x1 + L, y1);
            ctx.moveTo(x2 - L, y2); ctx.lineTo(x2 + L, y2);
        }
        ctx.stroke();
    }

    // ── History ───────────────────────────────────
    function addHistory(w, h) {
        const t = new Date().toLocaleTimeString('ko-KR', {
            hour: '2-digit', minute: '2-digit', second: '2-digit',
        });
        measurementHistory.unshift({ w, h, t });
        if (measurementHistory.length > 10) measurementHistory.pop();
        renderHistory();
    }

    function renderHistory() {
        el.historyPanel.classList.toggle('empty', measurementHistory.length === 0);
        el.historyList.innerHTML = measurementHistory
            .map((m) =>
                `<div class="history-item">` +
                `<span class="history-time">${m.t}</span><br>` +
                `<span class="history-values">${m.w.toFixed(2)} × ${m.h.toFixed(2)}</span> mm` +
                `</div>`
            ).join('');
    }

    function returnToReady() {
        stopPreview();
        clearOverlay();
        el.timerValue.style.color = '';
        el.timerValue.style.textShadow = '';
        setState('READY');
    }

    // ── Camera Error ──────────────────────────────
    function showCameraError(err) {
        el.cameraError.classList.remove('hidden');
        const msg = el.cameraError.querySelector('.error-msg');
        msg.textContent =
            err.name === 'NotAllowedError'  ? '카메라 접근이 거부되었습니다. 브라우저 설정에서 카메라 권한을 허용해주세요.' :
            err.name === 'NotFoundError'    ? '카메라를 찾을 수 없습니다.' :
            `카메라 오류: ${err.message}`;
    }

    // ── Helpers ───────────────────────────────────
    function setStatusDot(ind, mode) {
        const d = ind.querySelector('.status-dot');
        d.className = 'status-dot' + (mode === 'off' ? ' off' : mode === 'loading' ? ' loading' : '');
    }
    function setStatusText(ind, txt) {
        ind.querySelector('.status-text').textContent = txt;
    }

    // ── Boot ──────────────────────────────────────
    document.addEventListener('DOMContentLoaded', init);
})();
