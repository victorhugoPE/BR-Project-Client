// O par seco de `molhado.wgsl`. Desviar da conta da chuva com um `if` não basta: a placa do celular
// reserva registradores para ela em todo ponto (moto g34, 28/12: 36 quadros por segundo contra 42).
const MOLHADO: bool = false;

fn molhar(p: vec3f, n: vec3f, albedo: vec3f, luz: vec3f, chao: f32) -> vec3f { return albedo * luz; }
