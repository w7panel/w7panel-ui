<template>
    <div style="height:100%; width: 100%; position: relative;">
        <div
            v-if="showReconnectHint"
            class="ws-status-bar"
        >
            <span class="ws-status-text">终端连接已中断（{{ disconnectReasonText }}），输入暂不可用</span>
            <a-button size="mini" type="primary" @click="manualReconnect">重新连接</a-button>
        </div>
        <div ref="terminal" style="height:100%; width: 100%"></div>
    </div>
</template>

<script>
// import {Terminal} from 'xterm';
// import 'xterm/css/xterm.css';

import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import {FitAddon} from '@xterm/addon-fit';

import { AdventureTime } from 'xterm-theme';
import { createPanelWebSocket } from '@/utils/panel-websocket';

export default {
    props: ['token','command','show','type','keepAliveOnHide'],
    data(){
        return {
            socketUrl: '/panel-api/v1/tty',
            socket: null,
            socketClose: false,
            manualClose: false,
            term: null,
            xtermfit: null,
            ready: false,
            decoder: null,
            // token: '',
            firstMessage: true,
            resizeObserver: null,
            reportedSize: null,
            reconnectTimer: null,
            reconnectAttempts: 0,
            maxReconnectAttempts: 5,
            reconnectDelayMs: 1500,
            heartbeatTimer: null,
            heartbeatIntervalMs: 25000,
            showReconnectHint: false,
            disconnectReasonText: '',
        }
    },
    created(){
        // this.token = this.$route.query.token;
        if(this.show===true&&this.socket===null){
            this.$nextTick(()=>{
                this.initTerm();
                this.initSocket();
            })
        }
    },
    watch: {
        show(v){
            if(v === false){
                if (this.keepAliveOnHide) return;
                this.closeSocketGracefully();
            } else if (v === true) {
                this.$nextTick(() => {
                    if (!this.show) return;
                    if (!this.term) {
                        this.initTerm();
                    } else {
                        this.refreshTerminalSize();
                        this.term.focus();
                    }
                    if (!this.socket) this.initSocket();
                });
            }
        }
    },
    beforeUnmount(){
        this.closeSocketGracefully();
        if (this.resizeObserver) {
            this.resizeObserver.disconnect();
        } else {
            window.removeEventListener('resize', this.refreshTerminalSize);
        }
        this.term?.dispose();
    },
    methods: {
        stopHeartbeat(){
            if (this.heartbeatTimer) {
                clearInterval(this.heartbeatTimer);
                this.heartbeatTimer = null;
            }
        },
        startHeartbeat(){
            this.stopHeartbeat();
            this.heartbeatTimer = setInterval(() => {
                if (!this.socket || this.socketClose || this.socket.readyState !== WebSocket.OPEN) return;
                try {
                    this.socket.send('');
                } catch (e) {
                    console.error(e);
                }
            }, this.heartbeatIntervalMs);
        },
        clearReconnectTimer(){
            if (this.reconnectTimer) {
                clearTimeout(this.reconnectTimer);
                this.reconnectTimer = null;
            }
        },
        scheduleReconnect(){
            if (this.manualClose || this.show === false) return;
            this.showAbnormalDisconnectHint('连接异常中断');
            if (this.reconnectAttempts >= this.maxReconnectAttempts) {
                console.error('webshell-tty reconnect exhausted');
                this.showAbnormalDisconnectHint('自动重连次数已耗尽');
                return;
            }
            this.clearReconnectTimer();
            this.reconnectAttempts += 1;
            this.reconnectTimer = setTimeout(() => {
                if (this.manualClose || this.show === false) return;
                this.initSocket();
            }, this.reconnectDelayMs);
        },
        showAbnormalDisconnectHint(reason){
            this.disconnectReasonText = reason || '连接中断';
            this.showReconnectHint = true;
        },
        clearAbnormalDisconnectHint(){
            this.disconnectReasonText = '';
            this.showReconnectHint = false;
        },
        manualReconnect(){
            if (this.show === false) return;
            this.clearReconnectTimer();
            this.stopHeartbeat();
            this.manualClose = false;
            this.socketClose = true;
            if (this.socket) {
                try { this.socket.close(); } catch (e) { console.error(e); }
                this.socket = null;
            }
            this.reconnectAttempts = 0;
            this.clearAbnormalDisconnectHint();
            this.term?.writeln('\r\n[WebShell] 正在手动重连...\r\n');
            this.initSocket();
        },
        closeSocketGracefully(){
            this.manualClose = true;
            this.stopHeartbeat();
            this.clearReconnectTimer();
            this.clearAbnormalDisconnectHint();
            if(this.socket){
                try {
                    if (!this.socketClose && this.socket.readyState === WebSocket.OPEN) {
                        this.socket.send('exit\n');
                    }
                } catch (e) {
                    console.error(e);
                }
                this.socket.close();
                this.socketClose = true;
                this.socket = null;
            }
        },
        normalizeShellPath(shell){
            const raw = String(shell || 'bin/sh').trim();
            const normalized = raw.replace(/^\/+/, '');
            if (normalized === 'bin/bash') return '/bin/bash';
            return '/bin/sh';
        },
        async initSocket(){
            this.clearReconnectTimer();
            this.ready = false;
            this.manualClose = false;

            if(!this.socketUrl){return}
            if(this.socket){
                try { this.socket.close(); } catch (e) { console.error(e); }
            }
            
            let baseURL = '';
            if(window.__MICRO_APP_ENVIRONMENT__){
                baseURL = window?.microApp?.getData()?.requestUrl || '';
            }
            const shellPath = this.normalizeShellPath(this.type);
            const params = new URLSearchParams();
            params.set('api-token', this.token || '');
            params.set('shell', shellPath);
            const socket = await createPanelWebSocket(`${baseURL.replace(/\/$/,'')}${this.socketUrl}?${params.toString()}`);
            if (this.manualClose) {
                socket.close();
                return;
            }
            this.socket = socket;
            this.messageSocket(socket);
            socket.onopen = () => {
                if (this.socket !== socket) return;
                this.socketClose = false;
                this.reportedSize = null;
                this.reconnectAttempts = 0;
                this.clearReconnectTimer();
                this.clearAbnormalDisconnectHint();
                this.refreshTerminalSize();
                this.startHeartbeat();
            };
        },
        initTerm(){
            const term = new Terminal({
                theme: AdventureTime,
            });
            term.open(this.$refs["terminal"]);
            term.onData((data) => {
                this.sendData(data);
            });

            const fitAddon = new FitAddon()
            this.xtermfit = fitAddon;
            term.loadAddon(fitAddon);
            this.term = term;
            if (typeof ResizeObserver !== 'undefined') {
                this.resizeObserver = new ResizeObserver(this.refreshTerminalSize);
                this.resizeObserver.observe(this.$refs.terminal);
            } else {
                window.addEventListener('resize', this.refreshTerminalSize);
            }
            this.refreshTerminalSize();
            term.focus();
        },
        refreshTerminalSize(){
            const el = this.$refs.terminal;
            if (!el?.clientWidth || !el.clientHeight || this.show === false) return;

            this.xtermfit.fit();
            if (this.socketClose || this.socket?.readyState !== WebSocket.OPEN) return;

            const { rows, cols } = this.term;
            const size = `${rows}:${cols}`;
            if (this.reportedSize === size) return;
            this.colrows(rows, cols);
            this.reportedSize = size;
        },
        colrows(rows,cols){
            const buffer = new ArrayBuffer(4); // 2 bytes per number, total 4 bytes  
            const view = new Uint16Array(buffer);
            view[1] = cols;
            view[0] = rows;
            this.sendData(buffer);
        },
        sendData(message){
            if(!this.socket || this.socketClose || this.socket.readyState !== WebSocket.OPEN){return}
            this.socket.send(message);
        },
        messageSocket(socket) {
            socket.onmessage = (res) => {
                if (this.socket !== socket) return;
                let data = res?.data;
                this.ready = true;
                this.term.write(data);
                
                if(this.command && this.firstMessage){
                    this.firstMessage = false;
                    this.sendData(this.command);
                }
                return;
            }
            socket.onclose = ()=>{
                if (this.socket !== socket) return;
                console.log('socket close')
                this.stopHeartbeat();
                this.socketClose = true;
                this.socket = null;
                if (!this.manualClose) {
                    this.showAbnormalDisconnectHint('连接已关闭');
                    this.$message.warning('终端连接已断开，可点击“重新连接”恢复会话');
                    this.scheduleReconnect();
                }
            };
            socket.onerror = ()=>{
                if (this.socket !== socket) return;
                console.log('socket error')
                this.stopHeartbeat();
                this.socketClose = true;
                this.socket = null;
                if (!this.manualClose) {
                    this.showAbnormalDisconnectHint('网络或后端异常');
                    this.$message.warning('终端连接异常，可点击“重新连接”恢复会话');
                    this.scheduleReconnect();
                }
            };
        },
    },
}
</script>

<style>
.ws-status-bar{
    position: absolute;
    z-index: 2;
    right: 12px;
    top: 12px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 6px;
    background: rgba(255, 125, 0, 0.12);
    border: 1px solid rgba(255, 125, 0, 0.35);
}

.ws-status-text{
    font-size: 12px;
    color: #ff7d00;
}
</style>
