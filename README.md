# Ajedrez Neural ♞

Juego de ajedrez como **aplicación web** con un oponente autónomo que usa una **red neuronal** y varios
modelos de decisión y aprendizaje. Empaquetable en **Docker** y desplegable en **Kubernetes**.

## El agente

| Modelo | Cómo decide |
|---|---|
| **Novato** | Aleatorio con preferencia por capturas. |
| **Clásico α-β** | Alfa-beta con profundización iterativa, búsqueda de quietud y evaluación material + tablas de casillas. |
| **Red neuronal α-β** | Misma búsqueda, pero evalúa con una red de valor (769→64→32→1, JS puro) mezclada con la evaluación clásica. |
| **MCTS + red de valor** | Árbol de Monte Carlo tipo PUCT; los *priors* de política salen de evaluar cada hijo con la red y las hojas se valoran con ella (75 %) mezclada con la evaluación clásica (25 %). |
| **Adaptativo** | *Reacciona a ti*: perfila tu estilo (precisión, agresividad, errores graves) y un **bandido UCB1 contextual** elige el modelo que mejor le ha funcionado contra ese estilo. |

**Aprendizaje**
1. *Destilación*: la red imita la evaluación clásica (con aumento de datos por simetría de color).
2. *Autojuego TD(λ)*: la red se refina jugando contra sí misma y contra el evaluador clásico (`npm run train` o botón «Entrenar con autojuego»).
3. *En línea*: cada partida terminada contra un humano actualiza la red (TD(λ)) y la tabla del bandido.

La interfaz muestra la «mente» del agente: modelo elegido y motivo, profundidad/nodos/simulaciones, evaluación, probabilidad de victoria, línea principal, tus métricas de estilo y las activaciones de la red.

## Ejecutar en local

```bash
npm install
npm start            # http://localhost:8080
npm test             # pruebas del motor (mates, tácticas, red, modelos)
npm run train -- --games 40 --out models/base-weights.json   # reentrenar pesos base
```

## Docker

```bash
docker build -t ajedrez-neural:1.0.0 .
docker run --rm -p 8080:8080 -v pesos:/data ajedrez-neural:1.0.0
# o: docker compose up --build
```

## Kubernetes

```bash
# 1) Publica la imagen (o cárgala en kind/minikube)
docker build -t ajedrez-neural:1.0.0 .
kind load docker-image ajedrez-neural:1.0.0        # minikube: minikube image load ajedrez-neural:1.0.0
# En un clúster real: docker tag/push a tu registro y ajusta `image` en k8s/deployment.yaml (o `images:` en kustomization.yaml)

# 2) Despliega
kubectl apply -k k8s
kubectl -n ajedrez rollout status deploy/ajedrez
kubectl -n ajedrez port-forward svc/ajedrez 8080:80   # http://localhost:8080
```

Incluye: Namespace, ConfigMap, Deployment (2 réplicas, probes `/healthz` `/readyz`, contexto de seguridad no-root con
FS de solo lectura, límites de recursos), Service, Ingress (cambia el host), HPA (CPU 65 %, 2–8), PDB y NetworkPolicy.
Métricas Prometheus en `/metrics`.

### Variables de entorno
`PORT` (8080) · `WORKERS` hilos de búsqueda · `MAX_THINK_MS` · `LEARNING_ENABLED` · `DATA_DIR` (/data) ·
`TRAIN_ENABLED` + `ADMIN_TOKEN` (habilitan el autojuego vía API; con token se exige la cabecera `x-admin-token`).

### Notas de producción
- Los pesos aprendidos se guardan en `DATA_DIR`. Con `emptyDir` (por defecto) cada pod aprende de forma independiente y
  lo pierde al reiniciarse. Para persistir: `k8s/pvc-opcional.yaml` con 1 réplica (RWO), o un volumen RWX para varias.
- El aprendizaje en línea acepta partidas de cualquier visitante (solo posiciones terminales válidas y con límite de
  ritmo). En un servicio público considera `LEARNING_ENABLED=false` o moderar los datos.
