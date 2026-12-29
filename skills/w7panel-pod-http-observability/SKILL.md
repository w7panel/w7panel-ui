---
name: w7panel-pod-http-observability
description: Configure or diagnose W7Panel HTTP request monitoring for a single Kubernetes Pod using Cilium Hubble and a namespace-scoped CiliumNetworkPolicy. Use when HTTP requests are missing from Pod 高级诊断, when choosing a backend port for HTTP L7 rules, or when verifying and removing single-Pod HTTP observability.
---

# W7Panel 单 Pod HTTP 观测

应用详情「运行状态」→「高级诊断」里的「HTTP 请求」读取 `hubble_http_requests_total`。Hubble 导出器负责生成指标，w7panel-metrics 通过 `hubble-metrics` 端口采集。单 Pod 的观测范围由 Cilium L7 策略决定。

## 先核对流量路径

1. 确认目标集群、命名空间、Pod 名称、实际请求来源和后端端口。检查 Service 的 `targetPort` 或 Ingress 到后端的转发路径。Service 的 `port: 80` 如果转到 Pod 的 `8080`，策略应匹配 `8080`。也能用 Pod **容器端口名**，例如 `port: http`。
2. 确认 Cilium 已启用 Hubble、L7 代理和 `http` 或 `httpV2` 插件，并以 Pod 为 `sourceContext` 和 `destinationContext`。已有 `http` 时沿用，`http` 和 `httpV2` 不能同时启用。若全局前置条件缺失，先报告缺项，单 Pod 配置请求本身不授权调整全局 Cilium 配置。
3. 检查已有 Cilium 策略和采集状态。已有匹配目标端口及请求来源的 HTTP L7 规则时，直接验证流量和指标。

## 给一个现有 Pod 配置

以下示例涵盖 `default` 内单个 Pod，且已验证请求来自 `higress-system` 的 Higress 网关、后端为明文 HTTP/TCP 80。根据实际路径替换命名空间、来源、端口、策略名和标签值。策略名应未被占用，标签值在目标命名空间内应只匹配这一个 Pod。

```yaml
apiVersion: cilium.io/v2
kind: CiliumNetworkPolicy
metadata:
  name: observe-one-pod-http
  namespace: default
spec:
  endpointSelector:
    matchLabels:
      observability.w7panel.com/http-target: pod-a
  enableDefaultDeny:
    ingress: false
    egress: false
  ingress:
    - fromEndpoints:
        - matchLabels:
            k8s:io.kubernetes.pod.namespace: higress-system
            k8s:app: higress-gateway
      toPorts:
        - ports:
            - port: "80"
              protocol: TCP
          rules:
            http:
              - {}
```

`http: [{}]` 放行匹配端口上的 HTTP 方法和路径，但匹配流量仍会经过 L7 代理。只选经过确认的 HTTP 端口。HTTP L7 规则需要具体端口或容器端口名，`port: "0"` 不能用来通配。外部 HTTPS 在网关终止、后端走明文 HTTP 时可观测；TLS 一直透传到 Pod 时，这条规则看不到 HTTP 内容。

获得实际集群变更授权后，先校验再创建策略，最后只给目标 Pod 打标签。以下命令以已保存的 `observe-one-pod-http.yaml` 为例：

```bash
pod_http_namespace=default
pod_http_name=实际Pod名

kubectl -n "$pod_http_namespace" apply --dry-run=client --validate=strict -f observe-one-pod-http.yaml
kubectl -n "$pod_http_namespace" apply -f observe-one-pod-http.yaml
kubectl -n "$pod_http_namespace" label pod "$pod_http_name" observability.w7panel.com/http-target=pod-a
```

标签只写在当前 Pod 上。把标签写到 Deployment 的模板会选中副本，并可能触发滚动更新。直接给 Pod 打的标签会随 Pod 重建消失。

## 验证与撤回

1. 从策略匹配的来源走正常 Service 或网关发起只读 HTTP 请求，并确认请求落到目标 Pod。多副本 Service 可能转发给其他副本，`kubectl port-forward` 也不等同于应用的真实数据路径。
2. 等采集后在 VictoriaMetrics 查原始计数器。把示例中的命名空间和 Pod 名换成真实值。至少有两个采样点后再对比页面的速率图。

```promql
hubble_http_requests_total{destination="default/实际Pod名"}
sum by (source, destination) (
  rate(hubble_http_requests_total{destination="default/实际Pod名"}[5m])
)
```

3. 原始 Hubble `/metrics` 没有该序列时，检查请求来源、后端端口、TLS 和 L7 策略是否匹配。原始端点已有序列但 VictoriaMetrics 没有时，检查 vmagent 的 Hubble target、采集时间以及指标是否带 `namespace/pod` 形式的标签。

只撤回本次创建的资源和标签。复用的策略或已有标签由其维护方处理：

```bash
kubectl -n "$pod_http_namespace" label pod "$pod_http_name" observability.w7panel.com/http-target-
kubectl -n "$pod_http_namespace" delete ciliumnetworkpolicy observe-one-pod-http
```

[Cilium 1.16 L7 可观测性](https://docs.cilium.io/en/v1.16/observability/visibility/) · [Cilium 1.16 Hubble 指标](https://docs.cilium.io/en/v1.16/observability/metrics/#hubble-exported-metrics) · [Cilium 1.16.4 端口校验](https://github.com/cilium/cilium/blob/v1.16.4/pkg/policy/api/rule_validation.go#L458-L474)
