// Synchronous Node-API adapter. Do not retain views or call JS while Rust
// borrows these buffers. No private V8 APIs or Electron-version-specific ABI.
#include <node_api.h>
#include <stdint.h>
#include <stdbool.h>
extern int32_t mesh_compact(const float *, size_t, const uint32_t *, size_t, uint32_t *, size_t, float *, size_t, uint32_t *, size_t);
extern int32_t mesh_sparse(const float *, size_t, const double *, size_t, uint32_t *, size_t, double *, size_t, uint32_t *, size_t);
extern int32_t mesh_groups(const uint32_t *, size_t, const uint8_t *, size_t, uint32_t *, size_t, uint32_t *, size_t);
extern int32_t mesh_cluster(const float *, size_t, const double *, size_t,
                            uint32_t *, size_t, double *, size_t, uint32_t *, size_t);
extern int32_t mesh_faces(const uint32_t *, size_t, const uint32_t *, size_t,
                          uint32_t *, size_t, uint32_t *, size_t);
extern int32_t mesh_reduce(const double *, size_t, float *, size_t);
extern int32_t mesh_normals(const float *, size_t, const uint32_t *, size_t, float *, size_t);
extern int32_t mesh_xml(const uint8_t *, size_t, float *, size_t, uint32_t *, size_t,
                        uint8_t *, size_t, uint32_t *, size_t, const double *, size_t);

extern int32_t mesh_stl(const uint8_t *, size_t, float *, size_t, float *, size_t, double *, size_t);
extern int32_t catalog_groups(const uint8_t *,size_t,const uint32_t *,size_t,uint32_t *,size_t);
#define F napi_float32_array
#define U napi_uint32_array
#define D napi_float64_array
#define B napi_uint8_array
typedef struct { void *p; size_t n; } View;
typedef struct {
    const char *name;
    int arity;
    napi_typedarray_type types[7];
} Op;
enum { NORMALS, CLUSTER, REDUCE, FACES, XML, COMPACT, SPARSE, GROUPS, STL, CATALOG };
static const Op ops[] = {
    {"normals", 3, {F,U,F}}, {"cluster", 5, {F,D,U,D,U}},
    {"reduce", 2, {D,F}}, {"faces", 4, {U,U,U,U}},
    {"xml", 6, {B,F,U,B,U,D}},
    {"compact", 5, {F,U,U,F,U}},
    {"sparse", 5, {F,D,U,D,U}}, {"groups", 4, {U,B,U,U}},
    {"stl", 4, {B,F,F,D}}, {"catalogGroups", 3, {B,U,U}}
};

static napi_value fail(napi_env env, const char *message) {
    napi_throw_error(env,NULL,message);
    return NULL;
}

#define V(i) v[i].p,v[i].n
static napi_value run(napi_env env, napi_callback_info info) {
    napi_value argv[8], result;
    size_t argc=8;
    void *data;
    if(napi_get_cb_info(env,info,&argc,argv,NULL,&data)!=napi_ok) return fail(env,"Argument error");
    const Op *op=(const Op*)data;
    if(argc!=(size_t)op->arity) return fail(env,"Arity mismatch");
    View v[7];
    uintptr_t start[7],end[7];
    for (size_t i=0;i<argc;i++) {
        napi_typedarray_type t;
        napi_value ab;
        bool normal=false;
        if (napi_get_typedarray_info(env,argv[i],&t,&v[i].n,&v[i].p,&ab,NULL)!=napi_ok ||
            t!=op->types[i] || !v[i].n || !v[i].p ||
            napi_is_arraybuffer(env,ab,&normal)!=napi_ok || !normal)
            return fail(env,"Expected non-empty, unshared typed array");
        const size_t width=t==D?8:(t==B?1:4);
        start[i]=(uintptr_t)v[i].p;
        if (start[i]%width || v[i].n>(UINTPTR_MAX-start[i])/width || v[i].n>(512u*1024u*1024u)/width)
            return fail(env,"Invalid view size or alignment");
        end[i]=start[i]+v[i].n*width;
        for(size_t j=0;j<i;j++)
            if(start[i]<end[j] && start[j]<end[i]) return fail(env,"Overlapping views");
    }
    int32_t code;
    switch(op-ops) {
        case CATALOG: code=catalog_groups(V(0),V(1),V(2)); break;
        case STL: code=mesh_stl(V(0),V(1),V(2),V(3)); break;
        case NORMALS: code=mesh_normals(V(0),V(1),V(2)); break;
        case CLUSTER: code=mesh_cluster(V(0),V(1),V(2),V(3),V(4)); break;
        case REDUCE: code=mesh_reduce(V(0),V(1)); break;
        case FACES: code=mesh_faces(V(0),V(1),V(2),V(3)); break;
        case SPARSE: code=mesh_sparse(V(0),V(1),V(2),V(3),V(4)); break;
        case GROUPS: code=mesh_groups(V(0),V(1),V(2),V(3)); break;
        case COMPACT: code=mesh_compact(V(0),V(1),V(2),V(3),V(4)); break;
        case XML: code=mesh_xml(V(0),V(1),V(2),V(3),V(4),V(5)); break;
        default: return fail(env,"Bad operation");
    }
    if (code==-2) return fail(env,"3MF native operation failed");
    if(napi_create_int32(env,code,&result)!=napi_ok) return fail(env,"Result error");
    return result;
}

NAPI_MODULE_INIT() {
    for (size_t i=0;i<sizeof(ops)/sizeof(ops[0]);i++) {
        napi_value f;
        if(napi_create_function(env,ops[i].name,NAPI_AUTO_LENGTH,run,(void*)&ops[i],&f)!=napi_ok ||
           napi_set_named_property(env,exports,ops[i].name,f)!=napi_ok) return fail(env,"Export error");
    }
    return exports;
}
