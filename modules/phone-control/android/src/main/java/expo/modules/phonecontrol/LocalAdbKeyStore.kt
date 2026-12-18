package expo.modules.phonecontrol

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import org.bouncycastle.asn1.ASN1Encodable
import org.bouncycastle.asn1.ASN1Integer
import org.bouncycastle.asn1.ASN1UTCTime
import org.bouncycastle.asn1.DERBitString
import org.bouncycastle.asn1.DERNull
import org.bouncycastle.asn1.DERSequence
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers
import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.asn1.x509.AlgorithmIdentifier
import org.bouncycastle.asn1.x509.SubjectPublicKeyInfo
import java.io.ByteArrayInputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.SecureRandom
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Date
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class AdbKeyUnreadableException(cause: Throwable) : Exception("Stored ADB key is unreadable; re-pairing required", cause)

internal class LocalAdbKeyStore(context: Context) {
  private val storage = AtomicFile(File(context.noBackupFilesDir, "phone-control-adb-identity"))
  private val random = SecureRandom()
  val hasIdentity: Boolean get() = storage.baseFile.isFile

  /** For reconnecting to an already paired daemon: never silently rotate a corrupted key. */
  fun forConnect(): KeyStore.PrivateKeyEntry = synchronized(identityLock) {
    if (!hasIdentity) return generate()
    try {
      load()
    } catch (error: Exception) {
      throw AdbKeyUnreadableException(error)
    }
  }

  /** For interactive pairing: automatically recover from corrupted/invalidated keystore material by generating a fresh key. */
  fun forPairing(): KeyStore.PrivateKeyEntry = synchronized(identityLock) {
    if (!hasIdentity) return generate()
    try {
      load()
    } catch (_: Exception) {
      deleteWrappingKey()
      generate()
    }
  }

  fun loadOrCreate(): KeyStore.PrivateKeyEntry = forConnect()

  fun reset(): KeyStore.PrivateKeyEntry = synchronized(identityLock) {
    deleteWrappingKey()
    generate()
  }

  private fun deleteWrappingKey() {
    runCatching {
      val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
      if (store.containsAlias(WRAPPING_ALIAS)) store.deleteEntry(WRAPPING_ALIAS)
    }
  }

  private fun load(): KeyStore.PrivateKeyEntry = DataInputStream(storage.openRead()).use { input ->
    check(input.readInt() == VERSION)
    val iv = ByteArray(IV_BYTES).also(input::readFully)
    val certificate = input.readField()
    val encrypted = input.readField()
    check(input.read() == -1)
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, wrappingKey(create = false), GCMParameterSpec(128, iv))
    cipher.updateAAD(certificate)
    val privateBytes = cipher.doFinal(encrypted)
    try {
      val key = KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(privateBytes))
      KeyStore.PrivateKeyEntry(key, arrayOf(decode(certificate)))
    } finally {
      privateBytes.fill(0)
    }
  }

  private fun generate(): KeyStore.PrivateKeyEntry {
    val pair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048, random) }.generateKeyPair()
    val certificate = selfSignedCertificate(pair)
    val certificateBytes = certificate.encoded
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, wrappingKey(create = true))
    cipher.updateAAD(certificateBytes)
    val privateBytes = pair.private.encoded
    val encrypted = try {
      cipher.doFinal(privateBytes)
    } finally {
      privateBytes.fill(0)
    }
    check(cipher.iv.size == IV_BYTES)
    val output = storage.startWrite()
    try {
      DataOutputStream(output).apply {
        writeInt(VERSION)
        write(cipher.iv)
        writeInt(certificateBytes.size)
        write(certificateBytes)
        writeInt(encrypted.size)
        write(encrypted)
        flush()
      }
      storage.finishWrite(output)
    } catch (error: Exception) {
      storage.failWrite(output)
      throw error
    }
    return KeyStore.PrivateKeyEntry(pair.private, arrayOf(certificate))
  }

  private fun wrappingKey(create: Boolean): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(WRAPPING_ALIAS, null) as? SecretKey)?.let { return it }
    check(create) { "Missing ADB wrapping key" }
    val spec = KeyGenParameterSpec.Builder(WRAPPING_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setKeySize(256)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .build()
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
      init(spec)
    }.generateKey()
  }

  private fun selfSignedCertificate(pair: KeyPair): X509Certificate {
    val subject = X500Name("CN=CherryPhoneControl")
    val algorithm = AlgorithmIdentifier(PKCSObjectIdentifiers.sha256WithRSAEncryption, DERNull.INSTANCE)
    val now = System.currentTimeMillis()
    val validity = sequence(
      ASN1UTCTime(Date(now - TimeUnit.DAYS.toMillis(1))),
      ASN1UTCTime(Date(now + TimeUnit.DAYS.toMillis(3650))),
    )
    val body = sequence(
      ASN1Integer(BigInteger(159, random).setBit(158)),
      algorithm, subject, validity, subject, SubjectPublicKeyInfo.getInstance(pair.public.encoded),
    )
    val signature = Signature.getInstance("SHA256withRSA").apply {
      initSign(pair.private, random)
      update(body.encoded)
    }.sign()
    return decode(sequence(body, algorithm, DERBitString(signature)).encoded)
  }

  private fun sequence(vararg values: ASN1Encodable): DERSequence = DERSequence(values)

  private fun decode(encoded: ByteArray): X509Certificate =
    CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(encoded)) as X509Certificate

  private fun DataInputStream.readField(): ByteArray {
    val length = readInt()
    check(length in 1..MAX_FIELD_BYTES)
    return ByteArray(length).also(::readFully)
  }

  companion object {
    private val identityLock = Any()
    private const val VERSION = 1
    private const val IV_BYTES = 12
    private const val MAX_FIELD_BYTES = 16 * 1024
    private const val WRAPPING_ALIAS = "cherry_phone_control_adb_wrap_v1"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
  }
}
