// Compiled locally by register-review-task.ps1 as a Windows GUI executable.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;

[assembly: AssemblyDescription("agent-harness-kit review launcher __BUILD_ID__")]

internal static class ReviewLauncher
{
    // Win32 JOBOBJECT_EXTENDED_LIMIT_INFORMATION, with pointer-sized fields on both architectures.
    [StructLayout(LayoutKind.Sequential)]
    private struct JobLimits
    {
        public long ProcessTime, JobTime;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSet, MaximumWorkingSet;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
        public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll")]
    private static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref JobLimits limits, int size);
    [DllImport("kernel32.dll")]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    private static bool JoinPrivateJob()
    {
        // Join before spawning so even immediate termination cannot strand Node.
        // Only this process owns the non-inheritable handle. Windows closes it on exit.
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        const int JobObjectExtendedLimitInformation = 9;
        const uint KillOnJobClose = 0x2000;
        var limits = new JobLimits { LimitFlags = KillOnJobClose };
        return job != IntPtr.Zero &&
            SetInformationJobObject(job, JobObjectExtendedLimitInformation, ref limits, Marshal.SizeOf(limits)) &&
            AssignProcessToJobObject(job, GetCurrentProcess());
    }

    private static int Main(string[] args)
    {
        try
        {
            if (args.Length != 0) return 64;
            string bin = AppDomain.CurrentDomain.BaseDirectory;
            string script = Path.Combine(bin, "review-operator.mjs");
            if (!File.Exists(script)) return 126;
            if (!JoinPrivateJob()) return 125;
            var start = new ProcessStartInfo {
                FileName = @"__NODE_PATH__",
                Arguments = "\"" + script + "\" --once",
                WorkingDirectory = Path.GetFullPath(Path.Combine(bin, "..")),
                UseShellExecute = false,
                CreateNoWindow = true
            };
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            start.EnvironmentVariables.Remove("NODE_PATH");
            using (Process child = Process.Start(start))
            {
                child.WaitForExit();
                return child.ExitCode;
            }
        }
        catch (Exception)
        {
            // Task Scheduler records this code. No exception dialog or sensitive log.
            return 125;
        }
    }
}
