//! Stream provisional records. A zero-length path and count commit the manifest.
use std::{
    collections::HashSet,
    env, fs,
    io::{self, Write},
    os::unix::ffi::OsStrExt,
    path::PathBuf,
    thread,
    time::UNIX_EPOCH,
};

const MAX: usize = 64 * 1024 * 1024;
#[derive(Default)]
struct Batch {
    dirs: Vec<PathBuf>,
    files: u64,
    bytes: Vec<u8>,
}
fn list(input: &[PathBuf], skip: &HashSet<String>, extensions: &[String]) -> io::Result<Batch> {
    let mut out = Batch::default();
    for dir in input {
        for item in fs::read_dir(dir)? {
            let entry = item?;
            let name = entry.file_name();
            let raw = name.to_str().ok_or(io::ErrorKind::InvalidData)?;
            let lower = raw.to_lowercase();
            if entry.file_type()?.is_dir() {
                if !raw.starts_with('.')
                    && !lower.starts_with("windows defender")
                    && !skip.contains(&lower)
                {
                    out.dirs.push(entry.path());
                }
                continue;
            }
            out.files += 1;
            if raw.starts_with('.')
                || raw.starts_with("printventory_")
                || !extensions.iter().any(|e| lower.ends_with(e))
            {
                continue;
            }
            let path = entry.path();
            let stat = fs::metadata(&path)?;
            let d = stat
                .modified()?
                .duration_since(UNIX_EPOCH)
                .map_err(|_| io::ErrorKind::InvalidData)?;
            // Match Node Stats.mtime Date rounding including half milliseconds.
            let ms = (d.as_secs() as f64 * 1000.0 + d.subsec_nanos() as f64 * 1e-6).round() as u64;
            let b = path.as_os_str().as_bytes();
            if out.bytes.len() + b.len() + 20 > MAX {
                return Err(io::ErrorKind::InvalidData.into());
            }
            out.bytes.extend_from_slice(&(b.len() as u32).to_le_bytes());
            out.bytes.extend_from_slice(b);
            out.bytes.extend_from_slice(&stat.len().to_le_bytes());
            out.bytes.extend_from_slice(&ms.to_le_bytes());
        }
    }
    Ok(out)
}
fn main() -> io::Result<()> {
    let mut args = env::args().skip(1);
    let root = args.next().ok_or(io::ErrorKind::InvalidInput)?;
    let extensions: Vec<String> = args
        .next()
        .ok_or(io::ErrorKind::InvalidInput)?
        .split(',')
        .map(str::to_owned)
        .collect();
    let skip: HashSet<_> = args.collect();
    let mut dirs = vec![PathBuf::from(root)];
    let mut bytes = 0usize;
    let mut output = io::stdout().lock();
    let mut total = 0u64;
    let workers = thread::available_parallelism().map_or(4, |p| p.get().min(8));
    while !dirs.is_empty() {
        let input = std::mem::take(&mut dirs);
        thread::scope(|scope| -> io::Result<()> {
            let tasks: Vec<_> = input
                .chunks(input.len().div_ceil(workers))
                .map(|chunk| scope.spawn(|| list(chunk, &skip, &extensions)))
                .collect();
            for task in tasks {
                let mut batch = task.join().map_err(|_| io::ErrorKind::Other)??;
                if bytes + batch.bytes.len() > MAX {
                    return Err(io::ErrorKind::InvalidData.into());
                }
                total += batch.files;
                dirs.append(&mut batch.dirs);
                bytes += batch.bytes.len();
                output.write_all(&batch.bytes)?;
            }
            Ok(())
        })?;
        eprintln!("{}", total);
    }
    output.write_all(&0u32.to_le_bytes())?;
    output.write_all(&total.to_le_bytes())
}
