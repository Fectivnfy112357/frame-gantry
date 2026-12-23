import { mountedGraph } from './render/graph.ts'
import { createMediumKit } from './environment/medium.ts'
import { mountedSky } from './environment/sky.ts'
import { mountedMeshTools } from './geometry/mesh-tools.ts'
import { mountedParticles } from './environment/ballistic.ts'
import { cameraDepth } from './camera/depth.ts'
import type { DomainClock } from '@framegantry/det'
import { mountedFields } from './environment/world-field.ts'
import { mountedPoints } from './environment/point-cloud.ts'
import { createPointBudget } from './environment/point-budget.ts'
import { mountedSolid } from './geometry/mounted-solid.ts'
import type { WorldBounds } from '@framegantry/schema'
import { projectScreenPoint } from './camera/projection.ts'
import { createPrecipitationEmitter } from './environment/precipitation.ts'
import { bindSurfaceQueries } from './geometry/surface-selection.ts'
import { mountedQueries } from './geometry/recorded-ray.ts'
import { mountedSurfaces } from './geometry/mounted-surface.ts'
import { mountedSupport } from './geometry/support-slide.ts'
import { mountedDeformation } from './geometry/deformed-surface.ts'
import type { WorldRayRecord } from './motion/world-motion.ts'
import { requireStaticRaySurface } from './geometry/intersections.ts'
import { environmentOperations } from './environment/index.ts'
import { bindMountedWeather, type WeatherNozzle, type WeatherWind } from './environment/mounted-weather.ts'
import { hasTerrainBandRender } from './materials/terrain-band-render.ts'
import { buildCoverageSurface } from './materials/coverage-surface.ts'
import { createSurface } from './materials/surface.ts'
import { mountedFinish } from './materials/finish.ts'
import { createPlanarSurface } from './materials/planar-surface.ts'
import { bindCharacter, bindShotCharacters, type PerformanceSeedScope } from './character/index.ts'
import { createDirection } from './direction.ts'
import { bindShotPerformance } from './character/shot-performance.ts'
import { createDiveConstraintSources } from './character/dive-constraint-sources.ts'
import { createStaging } from './staging.ts'
import { waterTrack } from './motion/water-contact-track.ts'
import { bindMechanism } from './motion/mechanism.ts'
import type { ReflectionHooks } from './scene-doc.ts'
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg'
import { createModelDoc, type CsgAdapter } from './model-doc.ts'
import { createSceneDoc } from './scene-doc.ts'
import { sceneInputSignature, type ScenePreparedSource } from './scene-preparation.ts'
import * as bindings from './bindings.ts'
import { validateGameSpec } from './game-doc.ts'
import { bindComponentDomains, bindDomain, domains } from './domains.ts'
import { bindLiveVehicle, bindVehicleMotion } from './motion/index.ts'
import { projectOpaqueAnchor } from './camera/opaque-projection.ts'
import { depthProvesForeground, rigidDepthExtent, rigidDepthRectangle } from './camera/depth-witness.ts'
import { createOpaqueGeometryIndex } from './camera/opaque-index.ts'

/**
 * scene3d 的 vendor 入口：宿主以 <script src="./vendor/scene3d.min.js"> 注入，
 * 由宿主 bootstrap 调 install(window) —— 此时 three.min.js 已执行，window.THREE 可用。
 *
 * 这里 import three-bvh-csg：esbuild 把它打进本包（不是组件包），
 * 其内部的 'three' 由别名指向 three-global-shim.ts，因此不会出现第二份 three。
 *
 * 两个能力共用同一份 three 与同一套 token 解析器：
 *  - build/validate（模型描述，）
 *  - buildScene/validateScene（场景描述，）
 * bind(theme) 为每个实例返回一套「解析器绑到该实例的 token guard」的入口：
 * 场景与模型描述里写的 token 名因此走与 ctx.theme 相同的越权读登记，不再是一条无声通道。
 */
export const SCENE3D_GLOBAL = '__renderSdkScene3d'

export function install(
  win: any,
  options: {
    resolveToken?: (token: string) => string | number | null
    performanceSeed?: PerformanceSeedScope
    vehicleCapture?: NonNullable<Parameters<typeof bindVehicleMotion>[1]>
  } = {}
): any {
  if (win && win[SCENE3D_GLOBAL]) return win[SCENE3D_GLOBAL]
  const performanceSeed =
    options.performanceSeed &&
    Object.freeze({
      ...options.performanceSeed,
      ...(options.performanceSeed.bindings
        ? { bindings: Object.freeze(options.performanceSeed.bindings.map((binding) => Object.freeze({ ...binding }))) }
        : {})
    })
  const THREE = win && win.THREE
  if (!THREE) throw new Error('E_SCENE3D_NO_THREE: vendor/three.min.js must run before vendor/scene3d.min.js')
  const csg: CsgAdapter = {
    Brush,
    Evaluator,
    ops: { union: ADDITION, subtract: SUBTRACTION, intersect: INTERSECTION }
  }

  const pointBudget = createPointBudget()
  function makeApi(
    resolveToken?: (token: string) => string | number | null,
    graphics?: ReflectionHooks,
    readView?: () => unknown,
    readScene?: () => unknown,
    ownsOpaqueUpload: () => boolean = () => false,
    stageContactSound?: Parameters<typeof createDirection>[5],
    certifyProjection?: (
      result: ReturnType<typeof projectOpaqueAnchor>,
      paintVisibility: ReturnType<typeof projectOpaqueAnchor>['visibility'],
      mesh?: object,
      axisDistance?: number,
      tracked?: { bounds: WorldBounds; pixel: [number, number] }
    ) => void,
    readPaint?: (mesh: object) => boolean,
    paintSize?: () => number,
    prepared?: ScenePreparedSource,
    instancePath?: string,
    paintDepthBits?: () => number | null,
    readTrackingDraws?: () => readonly object[] | null | undefined,
    paintDepthMaximum?: (
      rectangle: readonly [number, number, number, number],
      viewport: { width: number; height: number }
    ) => number | null,
    retainResource?: (resource: { dispose(): void }) => void,
    instanceClock?: DomainClock,
    recordRay?: (record: WorldRayRecord, sample?: object, verify?: () => void) => void,
    readSupport?: Parameters<typeof mountedSupport>[1]['readSupport'],
    readDraft?: () => unknown,
    finishes?: Pick<Parameters<typeof mountedFinish>[1], 'finishTexture' | 'registerFinish'>,
    checkPathTracing?: () => void
  ) {
    const modelApi = createModelDoc({
      THREE,
      resolveToken,
      csg,
      preparedModel:
        prepared &&
        ((raw) => {
          const model = prepared('model', sceneInputSignature(raw))
          return model?.kind === 'model' ? model.value : undefined
        }),
      preparedPrimitive:
        prepared &&
        ((input) => {
          const geometry = prepared('model-geometry', sceneInputSignature(input))
          return geometry?.kind === 'model-geometry' ? geometry.value : undefined
        })
    })
    const sceneApi = createSceneDoc({ THREE, graphics, resolveToken, buildModel: modelApi.build, prepared })
    const diveConstraints = createDiveConstraintSources(THREE)
    const prepareScene: typeof sceneApi.prepare = (doc) => {
      const prepared = sceneApi.prepare(doc)
      return {
        water: prepared.water,
        build(input) {
          const built = prepared.build(input)
          diveConstraints.add(built)
          return built
        }
      }
    }
    const buildScene: typeof sceneApi.build = (doc, input) => prepareScene(doc).build(input)
    const surface = createSurface(THREE, (name) => resolveToken?.(name) ?? null)
    function readCoverageTint(token: string): string {
      const value = resolveToken?.(token)
      if (typeof value !== 'string') throw new Error('E_COVERAGE_TINT: missing theme color ' + token)
      return value
    }
    const opaqueIndex = createOpaqueGeometryIndex(THREE, ownsOpaqueUpload)
    // An ID can only claim its enrolled mesh during this mount. Reused
    // names cannot revive proof for another object generation.
    const opaqueObjects = new Map<string, WeakRef<{ name: string; isGroup?: boolean }> | null>()
    const { motion: componentMotion, geom } = bindComponentDomains(THREE)
    const { motion: scheduledMotion, ...otherDomains } = domains
    const { bindNozzle, ...weather } = bindMountedWeather(THREE, readScene, instancePath)
    const kit = {
      character: bindCharacter(THREE, readScene),
      environment: { ...environmentOperations, ...weather, sky: mountedSky(THREE, retainResource) },
      surface,
      ...createPlanarSurface(THREE, graphics),
      precipitation: (
        input: Omit<
          Parameters<typeof createPrecipitationEmitter>[0],
          'id' | 'ray' | 'shelters' | 'receivers' | 'wind' | 'reuseStationaryLaunches' | 'launchDirection'
        >,
        ground: any,
        roofs: readonly any[],
        options?: { wind?: WeatherWind; nozzle?: WeatherNozzle }
      ) => {
        const scene = readScene?.()
        if (!instancePath || !scene) throw new Error('E_PRECIPITATION_SCOPE: no adopted component mount')
        const nozzle = options?.nozzle && bindNozzle(options.nozzle)
        const wind = options?.wind && environmentOperations.wind(options.wind)
        const groundId = instancePath + '/yard-top'
        const shelters = roofs.map((_, index) => instancePath + '/roof/' + index)
        const targets = [
          { surfaceId: groundId, mesh: ground },
          ...roofs.map((mesh, i) => ({ surfaceId: shelters[i]!, mesh }))
        ]
        const previousVersion = (attribute: any) => attribute?.version ?? attribute?.data?.version
        function requireScene(mesh: any, surfaceId: string) {
          let root = mesh
          while (root?.parent) root = root.parent
          if (!mesh?.isMesh || root !== scene || readScene?.() !== scene)
            throw new Error('E_PRECIPITATION_SCOPE: ' + surfaceId + ' is outside the bound scene')
          requireStaticRaySurface(mesh, surfaceId)
          mesh.updateWorldMatrix(true, false)
        }
        const bound = targets.map(({ mesh, surfaceId }) => {
          requireScene(mesh, surfaceId)
          const geometry = mesh.geometry
          const { position, normal } = geometry.attributes
          const index = geometry.index
          const attributes = [position, normal, index]
          const version = attributes.map(previousVersion)
          // An authored rain plane is a two-triangle quad. Its tiny buffers
          // can also be verified directly when a caller forgot needsUpdate.
          const quad =
            position?.count === 4 &&
            normal?.count === 4 &&
            index?.count === 6 &&
            attributes.every((attribute) => attribute.isBufferAttribute)
              ? attributes.map(({ array }) => ({ array, values: [...array] }))
              : null
          const drawRange = [geometry.drawRange.start, geometry.drawRange.count]
          const groups = JSON.stringify(geometry.groups)
          const materials = Array.isArray(mesh.material) ? [...mesh.material] : [mesh.material]
          const matrix = mesh.matrixWorld.clone()
          let drawn = materials.map((material) => !!material?.visible)
          return {
            mesh,
            geometry,
            materials,
            surfaceId,
            verify() {
              requireScene(mesh, surfaceId)
              const current: any[] = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
              if (
                !mesh.matrixWorld.equals(matrix) ||
                mesh.geometry !== geometry ||
                geometry.attributes.position !== position ||
                geometry.attributes.normal !== normal ||
                geometry.index !== index ||
                attributes.some((attribute, i) => previousVersion(attribute) !== version[i]) ||
                quad?.some(
                  ({ array, values }, i) =>
                    attributes[i].array !== array ||
                    array.length !== values.length ||
                    values.some((value, j) => !Object.is(array[j], value))
                ) ||
                geometry.drawRange.start !== drawRange[0] ||
                geometry.drawRange.count !== drawRange[1] ||
                JSON.stringify(geometry.groups) !== groups ||
                current.length !== materials.length ||
                materials.some((material, i) => material !== current[i])
              )
                throw new Error('E_PRECIPITATION_BINDING: ' + surfaceId + ' changed after stationary adoption')
              const visibility = current.map((material) => !!material?.visible)
              const changed = visibility.some((value, i) => value !== drawn[i])
              // The shared ray selects drawable triangles. Renew cached births when that input changes.
              drawn = visibility
              return changed
            }
          }
        })
        const surfaces = bindSurfaceQueries(THREE, targets)
        const emitter = createPrecipitationEmitter({
          ...input,
          ...(nozzle ? { origin: nozzle.origin, launchDirection: nozzle.direction } : {}),
          ...(wind ? { wind } : {}),
          id: instancePath,
          shelters,
          receivers: [groundId],
          reuseStationaryLaunches: true,
          ray: surfaces.ray
        })
        let releasedSurface: string | undefined
        const dropListeners: Array<() => void> = []
        for (const { mesh, geometry, materials, surfaceId } of bound) {
          const retire = () => {
            if (releasedSurface !== undefined) return
            releasedSurface = surfaceId
            for (const remove of dropListeners.splice(0)) remove()
          }
          for (const [resource, event] of [
            [mesh, 'removed'],
            [geometry, 'dispose'],
            ...materials.map((material) => [material, 'dispose'])
          ]) {
            resource.addEventListener(event, retire)
            dropListeners.push(() => resource.removeEventListener(event, retire))
          }
        }
        return {
          capacity: emitter.capacity,
          sampleAt(seconds: number) {
            if (releasedSurface) throw new Error('E_PRECIPITATION_SCOPE: ' + releasedSurface + ' released')
            nozzle?.verify()
            for (const target of bound) if (target.verify()) emitter.clearStationaryLaunches()
            return emitter.sampleAt(seconds)
          }
        }
      },
      coverageSurface: (
        input: Parameters<typeof buildCoverageSurface>[1],
        tint: Parameters<typeof buildCoverageSurface>[2]
      ) => {
        if (!instancePath || !readScene) throw new Error('E_COVERAGE_SCOPE: no adopted component mount')
        return buildCoverageSurface(
          THREE,
          input.staticMask
            ? { ...input, staticMask: { ...input.staticMask, color: readCoverageTint(input.staticMask.color) } }
            : input,
          {
            dry: readCoverageTint(tint.dry),
            wet: readCoverageTint(tint.wet),
            ...(tint.roughness !== undefined ? { roughness: tint.roughness } : {})
          },
          { instancePath, scene: readScene(), retainResource }
        )
      },
      bindings,
      finish: mountedFinish(THREE, { ...finishes, resolveToken, readScene, retainResource }),
      ...createStaging(THREE, geom.batch),
      ...createMediumKit(THREE, resolveToken, retainResource),
      renderGraph: mountedGraph(THREE, readScene, retainResource, checkPathTracing),
      depth: cameraDepth,
      particles: mountedParticles(THREE, readScene, retainResource),
      field: mountedFields(THREE, retainResource),
      points: mountedPoints(THREE, pointBudget, { instancePath, readScene, instanceClock, retainResource }),
      geom: {
        ...geom,
        ...mountedMeshTools(THREE, { readScene, retainResource }),
        surface: mountedSurfaces(THREE, readScene, retainResource),
        query: mountedQueries(THREE, { readScene, recordRay, retainResource }),
        solid: mountedSolid(THREE, csg, { readScene, retainResource }),
        deformation: mountedDeformation(THREE, { readScene, recordRay, retainResource }),
        supportSlide: mountedSupport(THREE, {
          readScene,
          instancePath,
          recordRay,
          retainResource,
          readView,
          readSupport,
          readDraft
        })
      },
      observeOpaqueMesh(subject: any) {
        let scene = subject
        while (scene?.parent) scene = scene.parent
        if (!scene || scene !== readScene?.() || (!subject?.isMesh && !subject?.isGroup)) return
        function enroll(node: any) {
          if (node.isMesh) opaqueIndex.observe(node)
          if (!readPaint || typeof node.name !== 'string' || !node.name) return
          if (!opaqueObjects.has(node.name)) opaqueObjects.set(node.name, new WeakRef(node))
          else if (opaqueObjects.get(node.name)?.deref() !== node) opaqueObjects.set(node.name, null)
        }
        enroll(subject)
        // The caller selects the group; membership must still be checked against
        // the actual main-view draw inventory, not inferred from a scene search.
        if (subject.isGroup)
          subject.traverse((child: any) => {
            if (child.isMesh) enroll(child)
          })
      },
      // Call from a published result reader: the host has locked the producer's current view.
      projectOpaqueAnchor: (
        point: Parameters<typeof projectOpaqueAnchor>[3],
        viewport: Parameters<typeof projectOpaqueAnchor>[4],
        identity: Parameters<typeof projectOpaqueAnchor>[5]
      ) => {
        const view = readView?.()
        const scene = readScene?.()
        const trackingDraws = readTrackingDraws?.()
        const enrolled = opaqueObjects.get(identity.objectId)?.deref()
        const mesh = enrolled?.name === identity.objectId ? enrolled : undefined
        const result =
          trackingDraws !== undefined || mesh?.isGroup
            ? projectScreenPoint(THREE, view, point, viewport, identity)
            : projectOpaqueAnchor(THREE, view, scene, point, viewport, identity, opaqueIndex)
        if (certifyProjection && readPaint && paintSize && trackingDraws !== null) {
          let axisDistance: number | undefined
          let tracked: { bounds: WorldBounds; pixel: [number, number] } | undefined
          const belongsToSubject = (candidate: object) => {
            if (!mesh) return false
            let node = candidate as { parent?: object }
            while (node !== mesh && node.parent) node = node.parent
            return node === mesh
          }
          const isTrackedDraw = (candidate: object) => {
            const node = candidate as { name?: string }
            return !!node.name && opaqueObjects.get(node.name)?.deref() === node && belongsToSubject(candidate)
          }
          if (
            mesh?.isGroup &&
            (!trackingDraws || trackingDraws.some((draw) => belongsToSubject(draw) && !isTrackedDraw(draw)))
          ) {
            // A new or renamed descendant is not silently treated as another
            // object. Reporting bounds for only the remaining proven children
            // would assign a false focus and visibility to the whole group.
            certifyProjection(result, result.visibility)
            return result
          }
          const verified = projectOpaqueAnchor(THREE, view, scene, point, viewport, identity, opaqueIndex, {
            target: mesh,
            size: paintSize,
            contains: readPaint,
            depthBits: paintDepthBits?.() ?? null,
            onVisibleDepth(value) {
              axisDistance = value
            },
            ...(trackingDraws
              ? {
                  tracking: {
                    draws: trackingDraws,
                    member: isTrackedDraw,
                    witness(bounds: WorldBounds, pixel: [number, number], value: number) {
                      axisDistance = value
                      tracked = { bounds, pixel }
                    }
                  }
                }
              : {})
          })
          let visibility = verified.visibility
          // Focus selection runs on the adopted primary draw before its
          // final composite. A full footprint can disprove visibility, but
          // it cannot select focus or stand in for a positive geometry hit.
          const bits = paintDepthBits?.()
          const proveFullyBehind = (target: any) => {
            const camera = view as any
            const position = target.geometry?.attributes?.position
            const index = target.geometry?.index
            const count = index?.count ?? position?.count
            target.updateWorldMatrix(true, false)
            if (
              target.isSkinnedMesh ||
              target.isBatchedMesh ||
              target.isInstancedMesh ||
              target.children.length ||
              target.geometry?.morphAttributes?.position?.length ||
              position?.itemSize !== 3 ||
              !Number.isSafeInteger(count) ||
              count <= 0 ||
              count > 100_000 ||
              !readPaint(target) ||
              !opaqueIndex.get(target) ||
              !camera?.isPerspectiveCamera ||
              bits == null ||
              !paintDepthMaximum
            )
              return false
            const matrix = new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse, target.matrixWorld)
            function* points() {
              for (let i = 0; i < count; i++) {
                const at = index ? index.getX(i) : i
                yield [position.getX(at), position.getY(at), position.getZ(at)]
              }
            }
            const extent = rigidDepthExtent(matrix.elements, camera.projectionMatrix.elements, points())
            const rectangle = extent && rigidDepthRectangle(extent, viewport)
            const maximum = rectangle ? paintDepthMaximum(rectangle, viewport) : null
            return maximum !== null && !!extent && depthProvesForeground(maximum, bits, extent.lower)
          }
          // Do not certify a grouped subject from only some descendants:
          // unobserved/unnamed draws may block layout proof, so require the
          // named target itself to be the sole leaf draw for depth fallback.
          if (
            mesh &&
            verified.clip === 'inside' &&
            verified.point &&
            paintDepthMaximum &&
            bits != null &&
            (!trackingDraws || trackingDraws.includes(mesh)) &&
            (visibility.kind === 'unknown' || (trackingDraws && visibility.kind === 'visible')) &&
            proveFullyBehind(mesh)
          ) {
            if (visibility.kind === 'visible') {
              visibility = { kind: 'unknown', reason: 'no-occluder-set' }
              tracked = undefined
              axisDistance = undefined
            } else {
              visibility = { kind: 'occluded', by: [], evidence: 'depth' }
            }
          }
          certifyProjection(result, visibility, mesh, axisDistance, tracked)
        }
        return result
      },
      waterTrack,
      build: modelApi.build,
      validate: modelApi.validate,
      isClosedManifold: modelApi.isClosedManifold,
      buildScene,
      validateScene: sceneApi.validate,
      heightAt: sceneApi.heightAt,
      validateGame: validateGameSpec,
      ...Object.fromEntries(Object.entries(otherDomains).map(([name, members]) => [name, bindDomain(members, THREE)])),
      motion: {
        ...bindDomain(scheduledMotion, THREE),
        ...componentMotion,
        mechanism: bindMechanism(THREE, readScene, instancePath, instanceClock),
        ...(options.vehicleCapture
          ? { vehicle: bindVehicleMotion(THREE, options.vehicleCapture, performanceSeed) }
          : {})
      },
      modelApi
    }
    const stage = {
      ...kit,
      localVehicle: bindLiveVehicle(THREE)
    }
    return {
      ...stage,
      ...createDirection(
        THREE,
        stage,
        bindShotPerformance(
          THREE,
          bindShotCharacters(
            THREE,
            performanceSeed,
            () => {
              const color = resolveToken?.('color.success')
              if (typeof color !== 'string') throw Error('E_MODEL_TOKEN_MISSING: color.success')
              return new THREE.Color(color)
            },
            (color, seed) => surface({ kind: 'cloth', color, seed, wear: 0 })
          ),
          readView,
          performanceSeed,
          diveConstraints.capture
        ),
        prepareScene,
        resolveToken,
        stageContactSound
      )
    }
  }

  const base = makeApi(options.resolveToken)

  /**
   * 实例级入口：token 解析绑到该实例的 guard，并把**布尔降级**转给宿主的 authoring 通道。
   *
   * 为什么在这里转：`build()` 的 `degraded[]` 是给调用方看的返回值，而「报告里有那个节点」
   * 要走页面的 `__renderSdk:authoring-degraded` 通道（「降级必须可见」）。
   * 让每个组件自己转发等于把这条判据交给作者——漏一次就少一条证据。所以注入时就绑好：
   * 谁调 `build()`，降级就自动进通道。
   */
  const bindFor = (
    theme: Record<string, string> | undefined,
    hooks?: {
      onDegraded?: (rec: unknown) => void
      instancePath?: string
      readView?: () => unknown
      readScene?: () => unknown
      ownsOpaqueUpload?: () => boolean
      stageContactSound?: Parameters<typeof createDirection>[5]
      certifyProjection?: Parameters<typeof makeApi>[6]
      readPaint?: (mesh: object) => boolean
      paintSize?: () => number
      paintDepthBits?: () => number | null
      readTrackingDraws?: () => readonly object[] | null | undefined
      paintDepthMaximum?: (
        rectangle: readonly [number, number, number, number],
        viewport: { width: number; height: number }
      ) => number | null
      prepared?: ScenePreparedSource
      retainResource?: (resource: { dispose(): void }) => void
      checkPathTracing?: () => void
      instanceClock?: DomainClock
      recordRay?: (record: WorldRayRecord, sample?: object, verify?: () => void) => void
      readSupport?: Parameters<typeof mountedSupport>[1]['readSupport']
      readDraft?: () => unknown
    } & Partial<ReflectionHooks> &
      Pick<Parameters<typeof mountedFinish>[1], 'finishTexture' | 'registerFinish'>
  ) => {
    const api = makeApi(
      (t: string) =>
        theme && Object.prototype.hasOwnProperty.call(theme, t) ? ((theme[t] ?? null) as string | null) : null,
      hooks?.shader && hooks?.planarReflection
        ? { shader: hooks.shader, planarReflection: hooks.planarReflection }
        : undefined,
      hooks?.readView,
      hooks?.readScene,
      hooks?.ownsOpaqueUpload,
      hooks?.stageContactSound,
      hooks?.certifyProjection,
      hooks?.readPaint,
      hooks?.paintSize,
      hooks?.prepared,
      hooks?.instancePath,
      hooks?.paintDepthBits,
      hooks?.readTrackingDraws,
      hooks?.paintDepthMaximum,
      hooks?.retainResource,
      hooks?.instanceClock,
      hooks?.recordRay,
      hooks?.readSupport,
      hooks?.readDraft,
      { finishTexture: hooks?.finishTexture, registerFinish: hooks?.registerFinish },
      hooks?.checkPathTracing
    )
    if (!hooks || typeof hooks.onDegraded !== 'function') return api
    const note = hooks.onDegraded
    const withNote = (built: any): any => {
      for (const d of built?.degraded ?? []) {
        note({ node: d.node, level: 'L0', reason: d.reason })
      }
      return built
    }
    return {
      ...api,
      build: (doc: unknown) => withNote(api.build(doc)),
      // SceneDoc 的 `BuiltScene` 没有 degraded[]（它的构造不跑布尔）：转发只覆盖模型侧，
      // 结构化降级目前只有 `build()` 会产出，因此这里不造一个空数组假装「场景也降级了」。
      buildScene: (doc: unknown, input: any = {}) => api.buildScene(doc, input)
    }
  }

  const global = {
    install,
    checkPoints: pointBudget.checkAt,
    /** The compiler and vendor are separate bundles; the binding registry lives here. */
    certifiesTerrainDiffuse: (subject: unknown) => hasTerrainBandRender(subject) !== undefined,
    /** 组件实例级入口：token 解析绑到该实例的 guard（未声明 token 会被记为越权读） */
    bind: bindFor,
    build: base.build,
    validate: base.validate,
    buildScene: base.buildScene,
    validateScene: base.validateScene,
    heightAt: base.heightAt,
    validateGame: base.validateGame,
    api: base.modelApi
  }
  win[SCENE3D_GLOBAL] = global
  return global
}
