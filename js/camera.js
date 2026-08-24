/**
 * camera.js — 카메라 스트림 및 프레임 캡처 모듈
 *
 * 후면 카메라 접근, 프레임 캡처, display ↔ video 좌표 변환을 담당합니다.
 * object-fit: cover 로 인한 크롭까지 보정합니다.
 */
(function () {
    'use strict';

    window.DropletApp = window.DropletApp || {};

    const Camera = {
        /** @type {HTMLVideoElement} */
        video: null,
        /** @type {MediaStream} */
        stream: null,
        /** @type {HTMLCanvasElement} */
        captureCanvas: null,
        /** @type {CanvasRenderingContext2D} */
        captureCtx: null,

        /**
         * DOM 요소 연결
         */
        init(videoElement, captureCanvas) {
            this.video = videoElement;
            this.captureCanvas = captureCanvas;
            this.captureCtx = captureCanvas.getContext('2d');
        },

        /**
         * 후면 카메라 스트림 시작
         * @returns {Promise<{width: number, height: number}>} 실제 비디오 해상도
         */
        async start() {
            const constraints = {
                video: {
                    facingMode: { ideal: 'environment' },
                    width: { ideal: 1920 },
                    height: { ideal: 1080 },
                },
                audio: false,
            };

            try {
                this.stream = await navigator.mediaDevices.getUserMedia(constraints);
            } catch (err) {
                console.error('카메라 접근 실패:', err);
                throw err;
            }

            this.video.srcObject = this.stream;

            return new Promise((resolve) => {
                this.video.onloadedmetadata = () => {
                    this.video.play();
                    // 캡처 캔버스를 실제 비디오 해상도에 맞춤
                    this.captureCanvas.width = this.video.videoWidth;
                    this.captureCanvas.height = this.video.videoHeight;
                    resolve({
                        width: this.video.videoWidth,
                        height: this.video.videoHeight,
                    });
                };
            });
        },

        /**
         * 현재 비디오 프레임을 ImageData 로 캡처
         * @returns {ImageData}
         */
        captureFrame() {
            const w = this.video.videoWidth;
            const h = this.video.videoHeight;
            this.captureCanvas.width = w;
            this.captureCanvas.height = h;
            this.captureCtx.drawImage(this.video, 0, 0, w, h);
            return this.captureCtx.getImageData(0, 0, w, h);
        },

        /**
         * 화면(display) 좌표 → 비디오 좌표 변환
         * (object-fit: cover 크롭 보정)
         */
        displayToVideo(displayX, displayY, displayWidth, displayHeight) {
            const videoW = this.video.videoWidth;
            const videoH = this.video.videoHeight;
            const displayAspect = displayWidth / displayHeight;
            const videoAspect = videoW / videoH;

            let scale, offsetX, offsetY;

            if (videoAspect > displayAspect) {
                // 비디오가 더 넓음 → 좌우 크롭
                scale = displayHeight / videoH;
                offsetX = (displayWidth - videoW * scale) / 2;
                offsetY = 0;
            } else {
                // 비디오가 더 높음 → 상하 크롭
                scale = displayWidth / videoW;
                offsetX = 0;
                offsetY = (displayHeight - videoH * scale) / 2;
            }

            return {
                x: (displayX - offsetX) / scale,
                y: (displayY - offsetY) / scale,
            };
        },

        /**
         * 비디오 좌표 → 화면(display) 좌표 변환
         */
        videoToDisplay(videoX, videoY, displayWidth, displayHeight) {
            const videoW = this.video.videoWidth;
            const videoH = this.video.videoHeight;
            const displayAspect = displayWidth / displayHeight;
            const videoAspect = videoW / videoH;

            let scale, offsetX, offsetY;

            if (videoAspect > displayAspect) {
                scale = displayHeight / videoH;
                offsetX = (displayWidth - videoW * scale) / 2;
                offsetY = 0;
            } else {
                scale = displayWidth / videoW;
                offsetX = 0;
                offsetY = (displayHeight - videoH * scale) / 2;
            }

            return {
                x: videoX * scale + offsetX,
                y: videoY * scale + offsetY,
            };
        },

        /**
         * 스트림 정지
         */
        stop() {
            if (this.stream) {
                this.stream.getTracks().forEach((t) => t.stop());
                this.stream = null;
            }
        },
    };

    window.DropletApp.Camera = Camera;
})();
